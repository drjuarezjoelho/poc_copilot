import requests

def run_tests():
    base_url = "http://localhost:8000/api/copilot"

    print("--- TESTE 1: ESTRUTURAÇÃO DE NOTA (Joelho) ---")
    res1 = requests.post(f"{base_url}/structure-note", json={"raw_text": "Paciente queixa de dor intensa no joelho há meses"})
    print(res1.status_code, res1.json())
    
    print("\n--- TESTE 2: EVOLUIR PLANO (Exames Laboratoriais - PCR Alto) ---")
    res2 = requests.post(f"{base_url}/evolve-plan", json={"action_type": "exames_laboratoriais", "extra_info": "PCR alto."})
    print(res2.status_code, res2.json())
    
    print("\n--- TESTE 3: EVOLUIR PLANO (Exames Laboratoriais - Vit D Baixa) ---")
    res3 = requests.post(f"{base_url}/evolve-plan", json={"action_type": "exames_laboratoriais", "extra_info": "vitamina d baixa 15."})
    print(res3.status_code, res3.json())

    print("\n--- TESTE 4: EVOLUIR PLANO (Exame Físico - Artrose) ---")
    res4 = requests.post(f"{base_url}/evolve-plan", json={"action_type": "exame_fisico", "extra_info": "joelho crepita com sinais de artrose"})
    print(res4.status_code, res4.json())

if __name__ == "__main__":
    run_tests()
