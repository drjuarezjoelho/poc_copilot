# HospitalCore — Instruções de Execução (Docker)

Este repositório está configurado para rodar via Docker Compose, orquestrando os serviços de Gateway, PEP e Copilot Clínico.

## Pré-requisitos
- Docker e Docker Compose instalados.

## Como rodar

1. **Configurar Ambiente:**
   - Renomeie o arquivo `.env.example` para `.env`.
   - Insira sua `ANTHROPIC_API_KEY` (opcional para rodar com mock, mas necessária para IA real).

2. **Subir os serviços:**
   ```bash
   docker-compose up --build
   ```

3. **Acessar o Painel:**
   - O frontend estará disponível em: [http://localhost:3000](http://localhost:3000)
   - Utilize as credenciais padrão:
     - **Usuário:** `dr.carlos`
     - **Senha:** `medico123`

## Estrutura do Projeto
- `api_gw`: Gateway API, Autenticação e Hospedagem do Frontend (Porta 3000).
- `pep_svc`: Serviço de Prontuário Eletrônico com dados simulados (Porta 3001).
- `clin_copilot_svc`: Inteligência Clínica e Estruturação SOAP (Porta 8000).

## Observações
- Os exames enviados via upload são persistidos na pasta `api_gw/public/exams` (mapeada como volume).
- Para visualizar imagens DICOM no PACS Central, certifique-se de que o arquivo `study1_image1.dcm` existe na pasta `api_gw/public/dicom/`.
