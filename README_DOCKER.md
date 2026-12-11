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

## Testes automatizados

```bash
# Prontuário (checagem de alergia por regra, histórico de edição)
cd pep_svc && npm ci && npm test

# Gateway (o que o PDF afirma sobre a assinatura, e de quem é o nome impresso)
cd api_gw && npm ci && npm test

# Copilot (contrato de falha da IA) — não chama a Claude API nem o PEP
cd clin_copilot_svc && pip install -r requirements.txt && python -m unittest -v
```

### O que a camada de segurança clínica cobre — e o que não cobre

- **Alergia:** o Plano é cruzado por regra (`pep_svc/safety.js`) com as alergias do prontuário, ao estruturar,
  ao salvar e a cada edição. A tabela de classes é **mínima** e exige revisão clínica antes de uso real.
- **Interação medicamentosa:** **não** há regra. Só a IA olha; sem IA, a tela diz "NÃO verificadas".
- **Falha da IA:** nunca vira resumo, sugestão ou plano fabricado. A resposta traz `ai_status` e a tela mostra o aviso.
- **Edição de nota:** nenhuma versão é apagada; cada edição guarda a anterior, com autor e horário.

### Documentos em PDF — o que o papel afirma

- **Não há assinatura digital com validade.** O modo "digital" é simulação: o PDF sai com marca d'água
  "SIMULAÇÃO — SEM VALIDADE" e a linha "ASSINATURA DIGITAL SIMULADA — SEM VALIDADE JURÍDICA". Rascunho sai
  com marca de rascunho. O modo manual imprime a linha para assinar à mão e
  **também** sai marcado ("DEMONSTRAÇÃO — SEM VALIDADE"): nenhum PDF deste PoC sai sem marca d'água.
- **O nome impresso é o de quem redigiu e assinou**, gravado no documento — não o de quem baixa o PDF.
  Só o autor assina; documento emitido não é reassinado nem editado.
- **Receita passa pela mesma regra de alergia das notas.** Com alerta, a emissão exige ciência explícita,
  que fica registrada na assinatura.
- **Notificação de Receita A e B não são geradas:** são formulários oficiais, de numeração controlada.
- **A página do QR não comprova autenticidade** — mostra o registro deste sistema de demonstração, e diz isso.
