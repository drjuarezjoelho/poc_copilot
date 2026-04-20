import os
import json
import requests
from flask import Flask, jsonify, request
from anthropic import Anthropic
from dotenv import load_dotenv

# Carrega variáveis do .env se existir
load_dotenv()

app = Flask(__name__)

# Configurações
PEP_SERVICE_URL = os.getenv("PEP_SERVICE_URL", "http://localhost:3001/api/patients/{id}/context")
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")

# Inicializa Cliente Anthropic
client = Anthropic(api_key=ANTHROPIC_API_KEY)

def call_claude(system_prompt, user_content):
    """Auxiliar para chamadas à Claude API"""
    if not ANTHROPIC_API_KEY or ANTHROPIC_API_KEY == "mock-key":
        # Fallback para modo demonstração se não houver chave real
        return "MODO DEMONSTRAÇÃO: Chave da Anthropic não configurada. Configure o .env para IA real."

    try:
        message = client.messages.create(
            model="claude-3-haiku-20240307",
            max_tokens=1024,
            system=system_prompt,
            messages=[
                {"role": "user", "content": user_content}
            ]
        )
        return message.content[0].text
    except Exception as e:
        print(f"[CLIN_SVC] Erro na Claude API: {e}")
        return f"Erro ao processar com IA: {str(e)}"

# ═══ 1. SUMMARIZE PATIENT ═══
@app.route("/api/copilot/summarize/<patient_id>", methods=["GET"])
def summarize_patient_context(patient_id):
    try:
        url = PEP_SERVICE_URL.format(id=patient_id)
        response = requests.get(url, timeout=5)
        if response.status_code == 404:
            return jsonify({"error": "Paciente não encontrado no PEP"}), 404
        response.raise_for_status()
        patient_data = response.json()
    except requests.exceptions.RequestException as e:
        return jsonify({"error": f"Erro de comunicação com o PEP Service: {str(e)}"}), 502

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
    
    try:
        # Extrai JSON da resposta se a Claude puser texto ao redor
        json_start = raw_response.find('{')
        json_end = raw_response.rfind('}') + 1
        analysis = json.loads(raw_response[json_start:json_end])
    except:
        # Fallback se falhar o parse
        analysis = {
            "clinical_summary": raw_response,
            "suggestions": ["Revisar exames metabólicos", "Avaliar Vitamina D"],
            "alerts": ["Verificar alergias no prontuário físico"]
        }

    return jsonify({
        "patient_id": patient_id,
        "clinical_summary": analysis["clinical_summary"],
        "suggestions": analysis["suggestions"],
        "alerts": analysis["alerts"]
    })

# ═══ 2. VOICE STRUCTURE (SOAP) ═══
@app.route("/api/copilot/structure-note", methods=["POST"])
def structure_voice_note():
    data = request.json
    raw_text = data.get("raw_text", "")

    system_prompt = """Você deve transformar uma ditação médica livre em uma nota estruturada SOAP (Subjetivo, Objetivo, Avaliação, Plano).
O médico é um ortopedista regenerativo. Utilize terminologia técnica adequada (ex: gonartrose, ahlbäck, preparo do solo, meta-inflamação).

Formato de Saída (JSON):
{
  "structured": {
    "subjective": "...",
    "objective": "...",
    "assessment": "...",
    "plan": "..."
  },
  "suggestions": ["Sugerir classificação de Ahlbäck se for joelho", "Pedir PCR e Vit D se for regenerativo", ...]
}"""

    user_content = f"Ditação Médica: {raw_text}"
    raw_response = call_claude(system_prompt, user_content)
    
    try:
        json_start = raw_response.find('{')
        json_end = raw_response.rfind('}') + 1
        result = json.loads(raw_response[json_start:json_end])
    except:
        result = {
            "structured": {"subjective": raw_text, "objective": "", "assessment": "", "plan": ""},
            "suggestions": ["Erro ao estruturar nota na IA."]
        }

    return jsonify(result)

# ═══ 3. EVOLVE PLAN (Interactive) ═══
@app.route("/api/copilot/evolve-plan", methods=["POST"])
def evolve_plan():
    data = request.json
    action_type = data.get("action_type")
    extra_info = data.get("extra_info", "")
    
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

    user_content = f"Ação: {action_type}. Informação: {extra_info}"
    raw_response = call_claude(system_prompt, user_content)
    
    try:
        json_start = raw_response.find('{')
        json_end = raw_response.rfind('}') + 1
        result = json.loads(raw_response[json_start:json_end])
    except:
        result = {"evolution": {"objective": extra_info, "assessment": "IA processando...", "plan": "Prosseguir investigação."}}

    return jsonify(result)

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
