# HospitalCore — Instruções de Execução (Docker)

PoC orquestrada com Docker Compose: Gateway (BFF, Auth e frontend), PEP (mock) e Copilot Clínico.

## Pré-requisitos
- Docker e Docker Compose instalados.

## Como rodar

1. **Configurar ambiente:**
   - Copie `.env.example` para `.env`.
   - Defina um `JWT_SECRET` forte (32+ caracteres). Gere com:
     ```bash
     openssl rand -hex 32
     ```
   - (Opcional) Insira sua `ANTHROPIC_API_KEY` para IA real; sem ela, roda em modo demonstração.

2. **Subir os serviços:**
   ```bash
   docker-compose up --build
   ```

3. **Acessar o painel:**
   - Frontend em: http://localhost:3000

## Credenciais de demonstração (SOMENTE DEV)
Ativas apenas quando `ALLOW_DEMO_USERS=true` (padrão). **Em produção:** `ALLOW_DEMO_USERS=false` e integre um repositório real de usuários.

| Usuário       | Senha          | Perfil        |
|---------------|----------------|---------------|
| `dr.carlos`   | `medico123`    | Médico        |
| `enf.ana`     | `enfermeiro123`| Enfermagem    |
| `farm.lucia`  | `farm123`      | Farmácia      |
| `recep.maria` | `recep123`     | Recepção      |
| `admin`       | `admin123`     | Administrador |

## Segurança implementada nesta versão
- **Autenticação por cookie HttpOnly** (sem token em `localStorage`); JWT com segredo obrigatório via ambiente.
- **Rate limit** no login; proteção contra brute force.
- **Controle de acesso (RBAC/PHI):** apenas `medico`, `enfermeiro` e `admin` acessam dados clínicos e exames.
- **DICOM e PDFs de exames não são públicos:** exigem autenticação + perfil autorizado.
- **Anti path-traversal:** `patientId` validado por regex e contenção de diretório.
- **Cabeçalhos de segurança** (helmet/CSP) e **CORS restrito** (same-origin por padrão).
- **Mensagens de erro genéricas** (sem vazar detalhes internos) e **logs sem PHI**.
- **PEP e Copilot não expõem portas** ao host (somente rede interna do Docker).

## Estrutura do Projeto
- `api_gw`: Gateway API, Autenticação e Hospedagem do Frontend (Porta 3000).
- `pep_svc`: Serviço de Prontuário Eletrônico com dados simulados (interna, porta 3001).
- `clin_copilot_svc`: Inteligência Clínica e Estruturação SOAP (interna, porta 8000).

## Observações
- Os exames enviados são persistidos em `api_gw/public/exams` e servidos **apenas autenticados**.
- A "assinatura ICP-Brasil" é **simulada** nesta PoC e não tem validade jurídica.
- Para produção: use HTTPS (cookie `Secure`), banco real de usuários, criptografia de PHI em repouso e trilha de auditoria de acesso (LGPD).
