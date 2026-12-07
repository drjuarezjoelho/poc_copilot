import os
import json
import re
import requests
from flask import Flask, jsonify, request
from anthropic import Anthropic
from dotenv import load_dotenv

# Carrega variáveis do .env na raiz do projeto (independente do cwd)
load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.env'))

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 256 * 1024  # 256 KB por requisição

# Configurações
PEP_SERVICE_URL = os.getenv("PEP_SERVICE_URL", "http://localhost:3001/api/patients/{id}/context")
# Checagem determinística de alergia mora no PEP (uma implementação só, usada também ao salvar/editar).
PEP_SAFETY_URL = os.getenv("PEP_SAFETY_URL", PEP_SERVICE_URL.replace("/context", "/safety-check"))
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")
CLAUDE_MODEL = os.getenv("CLAUDE_MODEL", "claude-sonnet-5-5")
MAX_INPUT_CHARS = 20000
PATIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

# Estados possíveis de uma chamada à IA. Só AI_OK autoriza tratar o conteúdo como análise.
AI_OK = "ok"
AI_DEMO = "demo"                # sem chave configurada
AI_ERROR = "error"              # a chamada falhou
AI_UNPARSEABLE = "unparseable"  # respondeu, mas não no formato pedido

AI_STATUS_MESSAGE = {
    AI_OK: "",
    AI_DEMO: "Modo demonstração: chave da Anthropic não configurada. Nenhuma análise de IA foi feita.",
    AI_ERROR: "A IA não respondeu. Nenhuma análise de IA foi feita.",
    AI_UNPARSEABLE: "A IA respondeu fora do formato esperado. A resposta foi descartada.",
}

# Inicializa Cliente Anthropic
client = Anthropic(api_key=ANTHROPIC_API_KEY or "mock-key")


def call_claude(system_prompt, user_content):
    """Chama a Claude API. Retorna (status, texto).

    Nunca devolve mensagem de erro como se fosse conteúdo: em falha o texto é "" e o
    status diz o que houve. Quem chama decide o que mostrar — e não pode fabricar análise.
    """
    if not ANTHROPIC_API_KEY or ANTHROPIC_API_KEY == "mock-key":
        return AI_DEMO, ""
    try:
        message = client.messages.create(
            model=CLAUDE_MODEL,
            max_tokens=4096,
            system=system_prompt,
            messages=[{"role": "user", "content": user_content}]
        )
        # Modelos novos podem retornar blocos de "thinking" antes do texto;
        # concatena apenas os blocos textuais.
        parts = [b.text for b in message.content if getattr(b, "type", None) == "text"]
        text = "".join(parts).strip()
        if not text:
            return AI_ERROR, ""
        return AI_OK, text
    except Exception as e:  # noqa: BLE001
        # Log interno sem dados do paciente
        print(f"[CLIN_SVC] Erro na Claude API: {type(e).__name__}")
        return AI_ERROR, ""


def extract_json(raw_response):
    """Extrai o objeto JSON da resposta. Retorna None se não houver um dict válido."""
    try:
        json_start = raw_response.find("{")
        json_end = raw_response.rfind("}") + 1
        if json_start == -1 or json_end <= json_start:
            return None
        parsed = json.loads(raw_response[json_start:json_end])
        return parsed if isinstance(parsed, dict) else None
    except Exception:  # noqa: BLE001
        return None


def ask_ai_json(system_prompt, user_content):
    """Retorna (status, dict|None). O dict só existe quando status == AI_OK."""
    status, text = call_claude(system_prompt, user_content)
    if status != AI_OK:
        return status, None
    parsed = extract_json(text)
    if parsed is None:
        return AI_UNPARSEABLE, None
    return AI_OK, parsed


def str_list(value, max_items=50):
    if not isinstance(value, list):
        return []
    return [str(v) for v in value if isinstance(v, (str, int, float)) and str(v).strip()][:max_items]


# ═══ 1. SUMMARIZE PATIENT ═══
@app.route("/api/copilot/summarize/<patient_id>", methods=["GET"])
def summarize_patient_context(patient_id):
    if not PATIENT_ID_RE.match(patient_id):
        return jsonify({"error": "Identificador de paciente inválido."}), 400

    try:
        url = PEP_SERVICE_URL.format(id=patient_id)
        response = requests.get(url, timeout=5)
        if response.status_code == 404:
            return jsonify({"error": "Paciente não encontrado no PEP."}), 404
        response.raise_for_status()
        patient_data = response.json()
    except requests.exceptions.RequestException:
        return jsonify({"error": "Erro de comunicação com o serviço de prontuário."}), 502

    # Fatos do prontuário, lidos direto do registro — não passam pelo modelo.
    record_allergies = str_list(patient_data.get("allergies"))
    allergies_recorded = isinstance(patient_data.get("allergies"), list)

    system_prompt = """Você é um Assistente Clínico IA (Copilot) especializado em Ortopedia e Medicina Regenerativa no Brasil.
Seu objetivo é analisar os dados do prontuário e fornecer um resumo executivo técnico, alertas de segurança e sugestões de conduta focadas em 'Otimização Metabólica' e 'Preparo do Solo Biológico'.

Formato de Saída Obrigatório (JSON):
{
  "clinical_summary": "resumo técnico aqui",
  "suggestions": ["sugestão 1", "sugestão 2"],
  "alerts": ["alerta crítico aqui"]
}
Mantenha o tom profissional. Priorize identificar alergias e meta-inflamação."""

    user_content = f"Dados do Paciente: {json.dumps(patient_data, indent=2)}"

    ai_status, analysis = ask_ai_json(system_prompt, user_content)

    # Se a IA falhou, NÃO se devolve resumo, sugestão nem alerta inventado:
    # campos vazios e o status dizendo por quê.
    if ai_status != AI_OK:
        analysis = {}

    return jsonify({
        "patient_id": patient_id,
        "ai_status": ai_status,
        "ai_status_message": AI_STATUS_MESSAGE[ai_status],
        "clinical_summary": str(analysis.get("clinical_summary", "") or ""),
        "suggestions": str_list(analysis.get("suggestions")),
        "alerts": str_list(analysis.get("alerts"), 20),
        "record_allergies": record_allergies,
        "allergies_recorded": allergies_recorded,
    })


# ═══ 2. VOICE STRUCTURE (SOAP) — grounded no paciente ═══
def fetch_patient_context(patient_id):
    """Busca o contexto do paciente no PEP (best-effort; falha silenciosa)."""
    if not patient_id or not isinstance(patient_id, str) or not PATIENT_ID_RE.match(patient_id):
        return None
    try:
        url = PEP_SERVICE_URL.format(id=patient_id)
        r = requests.get(url, timeout=5)
        if r.status_code != 200:
            return None
        return r.json()
    except requests.exceptions.RequestException:
        return None


def rule_safety_check(patient_id, text):
    """Checagem determinística de alergia, feita pelo PEP. Retorna (rule_alerts, safety).

    Qualquer impossibilidade de checar vira allergy_check="not_done" com o motivo —
    nunca uma lista vazia que pareça "sem alertas".
    """
    not_done = {
        "allergy_check": "not_done",
        "allergy_check_reason": "",
        "allergies_on_record": 0,
        "interaction_check": "not_done_by_rule",
    }
    if not patient_id or not isinstance(patient_id, str) or not PATIENT_ID_RE.match(patient_id):
        not_done["allergy_check_reason"] = "Nenhum paciente selecionado: alergias NÃO verificadas."
        return [], not_done
    try:
        r = requests.post(PEP_SAFETY_URL.format(id=patient_id), json={"text": text}, timeout=5)
        if r.status_code != 200:
            not_done["allergy_check_reason"] = "Prontuário não respondeu à checagem: alergias NÃO verificadas."
            return [], not_done
        body = r.json()
        s = body.get("safety") or {}
        return str_list(body.get("ruleAlerts"), 50), {
            "allergy_check": "done" if s.get("allergyCheck") == "done" else "not_done",
            "allergy_check_reason": str(s.get("allergyCheckReason", "")),
            "allergies_on_record": int(s.get("allergiesOnRecord", 0) or 0),
            "interaction_check": "not_done_by_rule",
        }
    except (requests.exceptions.RequestException, ValueError):
        not_done["allergy_check_reason"] = "Prontuário indisponível: alergias NÃO verificadas."
        return [], not_done


@app.route("/api/copilot/structure-note", methods=["POST"])
def structure_voice_note():
    data = request.get_json(silent=True) or {}
    raw_text = data.get("raw_text", "")
    patient_id = data.get("patient_id")

    if not isinstance(raw_text, str) or not raw_text.strip() or len(raw_text) > MAX_INPUT_CHARS:
        return jsonify({"error": "Texto da ditação inválido."}), 400

    patient = fetch_patient_context(patient_id)
    patient_block = ""
    if patient:
        allergies = patient.get("allergies") or []
        conditions = patient.get("conditions") or []
        meds = [m.get("name", "") for m in (patient.get("currentMedications") or []) if isinstance(m, dict)]
        patient_block = (
            "\n\nDADOS DO PACIENTE (prontuário) — use para fundamentar Avaliação/Plano e gerar ALERTAS:\n"
            f"- Idade: {patient.get('age', '?')} | Sexo: {patient.get('gender', '?')}\n"
            f"- Comorbidades: {', '.join(conditions) if conditions else 'nenhuma registrada'}\n"
            f"- Alergias: {', '.join(allergies) if allergies else 'nenhuma registrada'}\n"
            f"- Medicações em uso: {', '.join(meds) if meds else 'nenhuma'}\n"
        )

    system_prompt = """Você é um assistente clínico de ortopedia/medicina regenerativa. Transforme a ditação médica em uma nota SOAP.
Fundamente Objetivo/Avaliação/Plano nos DADOS DO PACIENTE quando fornecidos.
Gere ALERTAS de segurança objetivos no array "alerts": (1) medicamento do plano ao qual o paciente é alérgico; (2) interação com medicação em uso; (3) sinais de alarme; (4) dados críticos ausentes. NÃO invente dados ausentes.
Formato de saída OBRIGATÓRIO (JSON):
{
  "structured": {"subjective": "...", "objective": "...", "assessment": "...", "plan": "..."},
  "suggestions": ["..."],
  "alerts": ["..."]
}
Se não houver alertas, retorne "alerts": [].""" + patient_block

    ai_status, result = ask_ai_json(system_prompt, f"Ditação Médica: {raw_text}")

    if ai_status == AI_OK and not isinstance(result.get("structured"), dict):
        ai_status, result = AI_UNPARSEABLE, None

    if ai_status == AI_OK:
        src = result["structured"]
        structured = {k: str(src.get(k, "") or "") for k in ("subjective", "objective", "assessment", "plan")}
        suggestions = str_list(result.get("suggestions"))
        ai_alerts = str_list(result.get("alerts"), 20)
        # A regra confere o Plano — o mesmo campo que o PEP confere ao salvar e ao editar.
        # (A ditação inteira não entra: "alérgico a dipirona" no relato dispararia sempre.)
        text_to_check = structured["plan"]
    else:
        # IA falhou: a ditação é preservada intacta em Subjetivo para o médico não perdê-la,
        # e nada é inventado. A checagem de regra roda mesmo assim, sobre a ditação crua.
        structured = {"subjective": raw_text, "objective": "", "assessment": "", "plan": ""}
        suggestions = []
        ai_alerts = []
        text_to_check = raw_text

    rule_alerts, safety = rule_safety_check(patient_id, text_to_check)
    safety["ai_status"] = ai_status
    safety["ai_status_message"] = AI_STATUS_MESSAGE[ai_status]
    # Interação medicamentosa só é olhada pela IA; sem IA, não foi olhada por ninguém.
    safety["interaction_check"] = "ai_only" if ai_status == AI_OK else "not_done"

    return jsonify({
        "structured": structured,
        "suggestions": suggestions,
        "alerts": ai_alerts,          # alertas da IA
        "rule_alerts": rule_alerts,   # alertas da regra determinística
        "safety": safety,
    })


# ═══ 2b. PARSE PATIENT HEADER (escuta assistida de cadastro) ═══
@app.route("/api/copilot/parse-patient", methods=["POST"])
def parse_patient():
    data = request.get_json(silent=True) or {}
    raw_text = data.get("raw_text", "")
    if not isinstance(raw_text, str) or not raw_text.strip() or len(raw_text) > MAX_INPUT_CHARS:
        return jsonify({"error": "Texto inválido."}), 400

    system_prompt = """Você é um assistente de cadastro clínico. A partir da ditação do médico com os dados do paciente,
extraia os campos em JSON. Não invente dados: use null, [] ou "" quando não informado.
Formato OBRIGATÓRIO (JSON):
{
  "name": "nome completo",
  "age": 0,
  "gender": "M|F|outro ou vazio",
  "phone": "telefone",
  "insurance": "convênio/plano",
  "chiefComplaint": "queixa principal",
  "conditions": ["comorbidades"],
  "allergies": ["alergias"],
  "medications": ["medicações em uso"],
  "history": "histórico relevante"
}"""

    ai_status, result = ask_ai_json(system_prompt, f"Ditação do cadastro: {raw_text}")
    if ai_status != AI_OK:
        result = {
            "name": "", "age": None, "gender": "", "phone": "", "insurance": "",
            "chiefComplaint": "", "conditions": [], "allergies": [], "medications": [], "history": ""
        }
    for k in ["conditions", "allergies", "medications"]:
        if not isinstance(result.get(k), list):
            result[k] = []
    result["ai_status"] = ai_status
    result["ai_status_message"] = AI_STATUS_MESSAGE[ai_status]
    return jsonify(result)


# ═══ 3. EVOLVE PLAN (Interactive) ═══
@app.route("/api/copilot/evolve-plan", methods=["POST"])
def evolve_plan():
    data = request.get_json(silent=True) or {}
    action_type = data.get("action_type")
    extra_info = data.get("extra_info", "")

    if not isinstance(action_type, str) or not action_type.strip() or len(action_type) > 100:
        return jsonify({"error": "Ação inválida."}), 400
    if not isinstance(extra_info, str) or not extra_info.strip() or len(extra_info) > MAX_INPUT_CHARS:
        return jsonify({"error": "Informação clínica inválida."}), 400

    system_prompt = """Você é o motor de suporte à decisão de um ortopedista.
O médico inseriu uma nova informação clínica (exame físico, laboratório ou classificação de imagem).
Atualize a Avaliação (A) e o Plano (P) baseando-se nesta nova evidência.
Sempre relacione com 'Preparo do Solo' e 'Otimização do Terreno Biológico' se houver indicação de cirurgia ou regenerativo.

Formato de Saída (JSON):
{
  "evolution": {
    "objective": "descrição curta do dado inserido",
    "assessment": "raciocínio clínico atualizado",
    "plan": "próximos passos enumerados"
  }
}"""

    ai_status, result = ask_ai_json(system_prompt, f"Ação: {action_type}. Informação: {extra_info}")

    # Esta rota SOBRESCREVE Avaliação e Plano na tela. Sem resposta válida da IA,
    # falha explicitamente em vez de devolver um plano de enfeite.
    if ai_status != AI_OK or not isinstance(result.get("evolution"), dict):
        status = ai_status if ai_status != AI_OK else AI_UNPARSEABLE
        return jsonify({
            "error": AI_STATUS_MESSAGE[status] + " Avaliação e Plano não foram alterados.",
            "code": "AI_UNAVAILABLE",
            "ai_status": status,
        }), 503

    evo = result["evolution"]
    return jsonify({
        "evolution": {k: str(evo.get(k, "") or "") for k in ("objective", "assessment", "plan")},
        "ai_status": AI_OK,
    })


@app.errorhandler(413)
def too_large(_e):
    return jsonify({"error": "Requisição muito grande."}), 413


@app.errorhandler(500)
def internal_error(_e):
    return jsonify({"error": "Erro interno."}), 500


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
