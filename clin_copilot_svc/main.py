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
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")
CLAUDE_MODEL = os.getenv("CLAUDE_MODEL", "claude-sonnet-5-5")
MAX_INPUT_CHARS = 20000
PATIENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

# Inicializa Cliente Anthropic
client = Anthropic(api_key=ANTHROPIC_API_KEY)


def call_claude(system_prompt, user_content):
    """Auxiliar para chamadas à Claude API. Não vaza detalhes internos ao cliente."""
    if not ANTHROPIC_API_KEY or ANTHROPIC_API_KEY == "mock-key":
        return "MODO DEMONSTRAÇÃO: Chave da Anthropic não configurada."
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
        return "".join(parts).strip()
    except Exception as e:  # noqa: BLE001
        # Log interno sem dados do paciente
        print(f"[CLIN_SVC] Erro na Claude API: {type(e).__name__}")
        return "Erro ao processar com IA."


def extract_json(raw_response, fallback):
    try:
        json_start = raw_response.find("{")
        json_end = raw_response.rfind("}") + 1
        if json_start == -1 or json_end <= json_start:
            raise ValueError("no json")
        return json.loads(raw_response[json_start:json_end])
    except Exception:  # noqa: BLE001
        return fallback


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

    raw_response = call_claude(system_prompt, user_content)

    analysis = extract_json(raw_response, {
        "clinical_summary": raw_response,
        "suggestions": ["Revisar exames metabólicos", "Avaliar Vitamina D"],
        "alerts": ["Verificar alergias no prontuário físico"]
    })

    return jsonify({
        "patient_id": patient_id,
        "clinical_summary": analysis.get("clinical_summary", ""),
        "suggestions": analysis.get("suggestions", []),
        "alerts": analysis.get("alerts", [])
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

    raw_response = call_claude(system_prompt, f"Ditação Médica: {raw_text}")

    result = extract_json(raw_response, {
        "structured": {"subjective": raw_text, "objective": "", "assessment": "", "plan": ""},
        "suggestions": ["Não foi possível estruturar a nota automaticamente."],
        "alerts": []
    })
    if not isinstance(result, dict):
        result = {"structured": {"subjective": raw_text}}
    result.setdefault("suggestions", [])
    result.setdefault("alerts", [])

    return jsonify(result)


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

    raw_response = call_claude(system_prompt, f"Ditação do cadastro: {raw_text}")
    result = extract_json(raw_response, {
        "name": "", "age": None, "gender": "", "phone": "", "insurance": "",
        "chiefComplaint": "", "conditions": [], "allergies": [], "medications": [], "history": ""
    })
    if not isinstance(result, dict):
        result = {"name": ""}
    for k in ["conditions", "allergies", "medications"]:
        if not isinstance(result.get(k), list):
            result[k] = []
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

    raw_response = call_claude(system_prompt, f"Ação: {action_type}. Informação: {extra_info}")

    result = extract_json(raw_response, {
        "evolution": {"objective": extra_info, "assessment": "IA processando...", "plan": "Prosseguir investigação."}
    })

    return jsonify(result)


@app.errorhandler(413)
def too_large(_e):
    return jsonify({"error": "Requisição muito grande."}), 413


@app.errorhandler(500)
def internal_error(_e):
    return jsonify({"error": "Erro interno."}), 500


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
