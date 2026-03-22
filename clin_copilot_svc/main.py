from flask import Flask, jsonify, request
import requests

app = Flask(__name__)

PEP_SERVICE_URL = "http://localhost:3001/api/patients/{id}/context"

def generate_mock_llm_response(patient_data: dict) -> dict:
    name = patient_data.get("name", "Desconhecido")
    conditions = patient_data.get("conditions", [])
    medications = patient_data.get("currentMedications", [])
    allergies = patient_data.get("allergies", [])
    recent_encounter = patient_data.get("recentEncounters", [{}])[0].get("notes", "Sem registro recente.")
    
    cond_text = ", ".join(conditions) if conditions else "nenhuma"
    med_text = ", ".join([f"{m['name']} ({m['dose']})" for m in medications]) if medications else "nenhum"
    all_text = ", ".join(allergies) if allergies else "nenhuma"
    
    summary = f"Paciente {name}, apresenta histórico de {cond_text}. Atualmente em uso de {med_text}. Alergias conhecidas: {all_text}.\nÚltima evolução: {recent_encounter}"
    
    suggestions = [
        "Sugerido reavaliar exames de sangue recentes de acordo com a condição de base.",
        "Considerar verificação de sinais vitais nas próximas 2 horas devido ao quadro."
    ]
    
    alerts = []
    if "Penicilina" in allergies:
        alerts.append("ALERTA: Paciente alérgico a Penicilina!")
    if "Dipirona" in allergies:
        alerts.append("ALERTA: Paciente alérgico a Dipirona!")
        
    return {
        "clinical_summary": summary,
        "suggestions": suggestions,
        "alerts": alerts
    }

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
        
    llm_analysis = generate_mock_llm_response(patient_data)
    
    return jsonify({
        "patient_id": patient_id,
        "clinical_summary": llm_analysis["clinical_summary"],
        "suggestions": llm_analysis["suggestions"],
        "alerts": llm_analysis["alerts"]
    })

@app.route("/api/copilot/structure-note", methods=["POST"])
def structure_voice_note():
    data = request.json
    raw_text = data.get("raw_text", "").lower()
    
    subjective = raw_text.capitalize()
    objective = "Aguardando testes especiais / palpação pelo exame físico."
    assessment = "Hipóteses em elaboração baseadas na queixa inicial."
    plan = "Defina os próximos passos da condução (Exame Físico Específico Ortopédico) para a IA fornecer suporte assertivo."
    
    # Ortopedia: Joelho
    if "joelho" in raw_text:
        assessment = "Hipótese: Osteoartrose de joelho a esclarecer, ou lesão meniscal/ligamentar. Necessário focar na Otimização Metabólica."
        objective = "Pendente testes ortopédicos (McMurray, Gaveta) e avaliação do Terreno Biológico (Vitamina D, PCR)."
        plan = "Aguardando Imagem (RX classificações Ahlbäck/Kellgren-Lawrence) e exames metabólicos antes de propor cirurgia."
        
    # Ortopedia: Coluna / Costas
    elif "costas" in raw_text or "lombar" in raw_text or "coluna" in raw_text:
        assessment = "Hipótese: Lombalgia ou lombociatalgia aguda. Atenção à inflamação sistêmica (Meta-inflamação)."
        objective = "Pendente testes neurológicos e Marcadores Inflamatórios (PCR, Vitamina D, Homocisteína)."
        plan = "Descartar red flags. Aguardando exame básico e avaliação metabólica (Preparo do Solo) antes de intervenções."
        
    # Ortopedia: Ombro
    elif "ombro" in raw_text:
        assessment = "Hipótese: Síndrome do Impacto / Lesão de Manguito Rotador."
        objective = "Pendente testes de impacto e força (Ex: Neer, Hawkins, Jobe)."
        plan = "Analisar restrição da amplitude de movimento no exame físico para definir conduta terapêutica."
        
    # Medicina Regenerativa / Ortobiológicos
    elif any(term in raw_text for term in ["regenerativa", "prp", "hialuronic", "hialurônico", "viscossup", "proloterapia", "ortobiológico", "bmac"]):
        assessment = "Hipótese: Indicação de Terapia Regenerativa (Ortobiológicos)."
        objective = "Avaliar grau de lesão tecidual e inflamação sistêmica base."
        plan = "Verificar o Terreno Biológico (ex: PCR, Vit D, status metabólico) para otimizar o preparo do solo antes da intervenção."

    # Genérico se falar só dor
    elif "dor" in raw_text:
        assessment = "Hipótese: Algia inespecífica no sistema musculoesquelético."

    return jsonify({
        "structured": {
            "subjective": subjective,
            "objective": objective,
            "assessment": assessment,
            "plan": plan
        }
    })

@app.route("/api/copilot/evolve-plan", methods=["POST"])
def evolve_plan():
    data = request.json
    action_type = data.get("action_type")
    extra_info_raw = data.get("extra_info", "")
    extra_info = extra_info_raw.lower()
    
    response = {"objective": "", "assessment": "", "plan": ""}
    
    if action_type == "exame_fisico":
        response["objective"] = f"Exame Físico Ortopédico (Adicionado por IA): {extra_info_raw.capitalize()}"
        
        if "gaveta" in extra_info or "lachman" in extra_info or "frouxidão" in extra_info:
            response["assessment"] = "Possível instabilidade articular do joelho sugerindo lesão do LCA/LCP, respaldada pelo teste positivo em exame físico."
            response["plan"] = "1. Indicar uso de analgesia e imobilizador (se quadro algico muito limitante).\n2. Solicitar Ressonância Magnética (RM) do joelho afetado para confirmação estrutural.\n3. Encaminhamento cirúrgico pendente de laudo e evolução."
            
        elif "crepita" in extra_info or "edema" in extra_info or "artrose" in extra_info:
            response["assessment"] = "Osteoartrose ou síndrome inflamatória articular agudizada. Possível falha do terreno biológico local."
            response["plan"] = "1. Iniciar Otimização Metabólica (Curcumina, Ômega-3) + Fisioterapia.\n2. Solicitar Radiografia (Classificação Ahlbäck / Kellgren-Lawrence) para definir gravidade."
            
        elif "lasègue" in extra_info or "lasegue" in extra_info:
            response["assessment"] = "Irritação radicular lombossacra sugerindo hérnia discal ou compressão medular."
            response["plan"] = "1. Tratar a dor aguda com medicação SOS.\n2. Considerar solicitação de RM da coluna lombossacra."
            
        else:
            response["assessment"] = "Quadro de dor musculoesquelética localizada, sem bloqueios mecânicos críticos relatados."
            response["plan"] = "Tratamento conservador inicial com analgésicos e repouso de esportes de impacto. Retorno SN."

    elif action_type == "exames_laboratoriais":
        response["objective"] = f"Marcadores Metabólicos: {extra_info}"
        
        if "pcr" in extra_info and ("alto" in extra_info or "elevado" in extra_info):
            response["assessment"] = "Meta-inflamação evidente (PCR alto). O terreno biológico inflamado aumenta risco de falha em cirurgias ou tratamentos convencionais."
            response["plan"] = "1. Protocolo Anti-inflamatório (Dieta Mediterrânea, Otimização com Ômega-3 e Curcumina).\n2. Adiar procedimentos invasivos eletivos até controle metabólico."
            
        elif "vitamina d" in extra_info and ("baixa" in extra_info or "deficiente" in extra_info):
            response["assessment"] = "Deficiência de Vitamina D identificada, comprometendo suporte osteomineral e reparo tecidual."
            response["plan"] = "1. Suplementar Vit D3 (alvo 40-60 ng/mL) associada a Vit K2 e Magnésio.\n2. Reavaliar em 8 semanas."
            
        else:
            response["assessment"] = "Exames avaliados. Avaliar integração com quadro ortopédico geral."
            response["plan"] = "Manter acompanhamento clínico e prosseguir investigação se necessário."

    elif action_type == "terapia_regenerativa":
        response["objective"] = f"Procedimento Regenerativo: {extra_info_raw}"
        response["assessment"] = "Indicação de Terapia Regenerativa. O sucesso e a longevidade funcional do procedimento ortobiológico são proporcionais à qualidade do Terreno Biológico do paciente."
        response["plan"] = f"1. Confirmar otimização de marcadores metabólicos antes da intervenção.\n2. Caso terreno esteja preparado, prosseguir com {extra_info_raw}.\n3. Caso haja meta-inflamação, adiar procedimento e focar na Otimização Metabólica."
            
    elif action_type == "sinais_vitais":
        response["objective"] = f"Sinais vitais: {extra_info}"
        response["assessment"] = "Parâmetros hemodinâmicos mantidos sem critério de gravidade."
        response["plan"] = "Prossiga com a avaliação física. Nenhuma intervenção de urgência de via aérea/hemodinâmica indicada no momento."
        
    else:
        response["objective"] = f"Ação médica: Solicitado -> {extra_info}"
        response["assessment"] = "Diagnóstico etiológico pendente de resultados laboratoriais/imagem."
        response["plan"] = "Aguardar resultados. Realizar estabilização clínica e conduta sintomática se necessário."
        
    return jsonify({"evolution": response})

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000)
