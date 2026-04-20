import requests
import os
import json

# Configuration
API_URL = "http://localhost:3000/api"
PATIENT_ID = "1"
USERNAME = "dr.carlos"
PASSWORD = "medico123"

def run_test():
    print("--- INICIANDO TESTE DE UPLOAD DE EXAMES ---")
    
    # 1. Login to get JWT
    print(f"\n1. Autenticando como {USERNAME}...")
    try:
        login_res = requests.post(f"{API_URL}/auth/login", json={
            "username": USERNAME,
            "password": PASSWORD
        })
        login_res.raise_for_status()
        auth_data = login_res.json()
        token = auth_data["token"]
        print("✓ Login bem-sucedido. Token obtido.")
    except Exception as e:
        print(f"✗ Erro no login: {e}")
        return

    headers = {"Authorization": f"Bearer {token}"}
    
    # 2. Create a dummy image for testing if not exists
    test_image_path = "test_exam.jpg"
    if not os.path.exists(test_image_path):
        from PIL import Image, ImageDraw
        img = Image.new('RGB', (800, 600), color = (255, 255, 255))
        d = ImageDraw.Draw(img)
        d.text((10,10), "TESTE DE EXAME - HospitalCore PoC", fill=(0,0,0))
        img.save(test_image_path)
        print(f"✓ Imagem de teste criada: {test_image_path}")

    # 3. Upload the photo
    print(f"\n2. Enviando foto de exame para o paciente {PATIENT_ID}...")
    try:
        with open(test_image_path, "rb") as f:
            files = [("photos", (test_image_path, f, "image/jpeg"))]
            data = {"patientId": PATIENT_ID, "examType": "Hemograma de Teste"}
            
            # Note: headers for multipart should NOT include Content-Type manually, 
            # requests handles it with the boundary
            upload_headers = {"Authorization": f"Bearer {token}"}
            
            upload_res = requests.post(
                f"{API_URL}/gateway/exams/upload", 
                headers=upload_headers, 
                data=data, 
                files=files
            )
            upload_res.raise_for_status()
            upload_result = upload_res.json()
            print("✓ Upload realizado com sucesso!")
            print(json.dumps(upload_result, indent=2, ensure_ascii=False))
            pdf_url = upload_result["pdf"]["url"]
    except Exception as e:
        print(f"✗ Erro no upload: {e}")
        if hasattr(e, 'response') and e.response:
            print(e.response.text)
        return

    # 4. List exams to verify
    print(f"\n3. Listando exames do paciente {PATIENT_ID}...")
    try:
        list_res = requests.get(f"{API_URL}/gateway/exams/{PATIENT_ID}", headers=headers)
        list_res.raise_for_status()
        exams_list = list_res.json()
        print(f"✓ Total de exames encontrados: {len(exams_list['exams'])}")
        
        found = any(e["url"] == pdf_url for e in exams_list["exams"])
        if found:
            print("✓ O PDF gerado está presente na lista de exames do paciente.")
        else:
            print("✗ O PDF gerado NÃO foi encontrado na lista.")
    except Exception as e:
        print(f"✗ Erro na listagem: {e}")

    print("\n--- TESTE CONCLUÍDO ---")

if __name__ == "__main__":
    run_test()
