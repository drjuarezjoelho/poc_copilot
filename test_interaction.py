import requests
import time
import sys
import json

time.sleep(2) # wait for servers to fully load
print("--- TESTANDO INTEGRAÇÃO DO COPILOT ---")
try:
    response = requests.get("http://localhost:8000/api/copilot/summarize/1")
    print(f"Status: {response.status_code}")
    print("Response:")
    print(json.dumps(response.json(), indent=2, ensure_ascii=False))
except Exception as e:
    print(f"Erro na requisição: {e}")
    sys.exit(1)
