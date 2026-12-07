"""Testes do serviço de copilot. Rodar dentro de clin_copilot_svc:

    python -m unittest -v

Nada aqui chama a Claude API nem o PEP de verdade: os dois são substituídos por dublês.
O que se testa é o contrato de falha — a IA pode cair, mas não pode cair em silêncio
nem deixar resultado fabricado no lugar.
"""
import json
import unittest
from unittest import mock

import requests

import main


class FakeResp:
    def __init__(self, status=200, body=None):
        self.status_code = status
        self._body = body or {}

    def json(self):
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.exceptions.HTTPError(str(self.status_code))


PATIENT = {
    "id": "2", "age": 42, "gender": "F",
    "allergies": ["Dipirona"], "conditions": ["Asma"],
    "currentMedications": [{"name": "Levotiroxina"}],
}

SAFETY_HIT = {
    "ruleAlerts": ["ALERGIA REGISTRADA: paciente alérgico a Dipirona, e \"Dipirona\" aparece no texto conferido."],
    "safety": {"allergyCheck": "done", "allergyCheckReason": "Plano conferido contra 1 alergia(s) registrada(s).",
               "allergiesOnRecord": 1},
}
SAFETY_CLEAN = {
    "ruleAlerts": [],
    "safety": {"allergyCheck": "done", "allergyCheckReason": "Plano conferido contra 1 alergia(s) registrada(s).",
               "allergiesOnRecord": 1},
}


def ai_returns(status, payload=None):
    text = json.dumps(payload) if isinstance(payload, dict) else (payload or "")
    return mock.patch.object(main, "call_claude", return_value=(status, text))


class Base(unittest.TestCase):
    def setUp(self):
        self.client = main.app.test_client()
        self.posted = []

        def fake_get(url, timeout=None):
            return FakeResp(200, PATIENT)

        def fake_post(url, json=None, timeout=None):
            self.posted.append({"url": url, "json": json})
            return FakeResp(200, self.safety_body)

        self.safety_body = SAFETY_CLEAN
        p1 = mock.patch.object(main.requests, "get", side_effect=fake_get)
        p2 = mock.patch.object(main.requests, "post", side_effect=fake_post)
        self.get = p1.start()
        self.post = p2.start()
        self.addCleanup(p1.stop)
        self.addCleanup(p2.stop)


class Summarize(Base):
    def test_ia_ok_devolve_analise_e_alergias_do_registro(self):
        with ai_returns(main.AI_OK, {"clinical_summary": "resumo", "suggestions": ["s1"], "alerts": ["a1"]}):
            r = self.client.get("/api/copilot/summarize/2").get_json()
        self.assertEqual(r["ai_status"], "ok")
        self.assertEqual(r["clinical_summary"], "resumo")
        self.assertEqual(r["record_allergies"], ["Dipirona"])

    def test_ia_falhou_nao_fabrica_resumo_nem_sugestao(self):
        for status in (main.AI_ERROR, main.AI_DEMO):
            with self.subTest(status=status), ai_returns(status):
                r = self.client.get("/api/copilot/summarize/2").get_json()
                self.assertEqual(r["ai_status"], status)
                self.assertEqual(r["clinical_summary"], "")
                self.assertEqual(r["suggestions"], [])
                self.assertEqual(r["alerts"], [])
                self.assertTrue(r["ai_status_message"])
                # o fato do prontuário continua lá, sem depender da IA
                self.assertEqual(r["record_allergies"], ["Dipirona"])

    def test_resposta_fora_do_formato_e_descartada(self):
        with ai_returns(main.AI_OK, "texto solto, sem JSON"):
            r = self.client.get("/api/copilot/summarize/2").get_json()
        self.assertEqual(r["ai_status"], "unparseable")
        self.assertEqual(r["clinical_summary"], "")


class StructureNote(Base):
    def post_note(self, body):
        return self.client.post("/api/copilot/structure-note", json=body)

    def test_ia_ok_confere_o_plano_por_regra(self):
        self.safety_body = SAFETY_HIT
        ai = {"structured": {"subjective": "s", "objective": "o", "assessment": "a", "plan": "Dipirona 1g"},
              "suggestions": [], "alerts": []}
        with ai_returns(main.AI_OK, ai):
            r = self.post_note({"raw_text": "dor, prescrevo dipirona", "patient_id": "2"}).get_json()
        self.assertEqual(self.posted[0]["json"], {"text": "Dipirona 1g"})
        self.assertEqual(len(r["rule_alerts"]), 1, "a IA não alertou; a regra tem de alertar")
        self.assertEqual(r["alerts"], [])
        self.assertEqual(r["safety"]["allergy_check"], "done")
        self.assertEqual(r["safety"]["interaction_check"], "ai_only")

    def test_ia_falhou_preserva_ditado_e_ainda_roda_a_regra(self):
        self.safety_body = SAFETY_HIT
        with ai_returns(main.AI_ERROR):
            r = self.post_note({"raw_text": "prescrevo dipirona 1g", "patient_id": "2"}).get_json()
        self.assertEqual(r["structured"]["subjective"], "prescrevo dipirona 1g")
        self.assertEqual(r["structured"]["plan"], "")
        self.assertEqual(r["suggestions"], [])
        self.assertEqual(r["safety"]["ai_status"], "error")
        self.assertEqual(r["safety"]["interaction_check"], "not_done")
        self.assertEqual(self.posted[0]["json"], {"text": "prescrevo dipirona 1g"})
        self.assertEqual(len(r["rule_alerts"]), 1)

    def test_sem_paciente_alergia_fica_nao_verificada(self):
        ai = {"structured": {"subjective": "s", "objective": "", "assessment": "", "plan": "Dipirona 1g"}}
        with ai_returns(main.AI_OK, ai):
            r = self.post_note({"raw_text": "dipirona"}).get_json()
        self.assertEqual(r["safety"]["allergy_check"], "not_done")
        self.assertIn("NÃO verificadas", r["safety"]["allergy_check_reason"])
        self.assertEqual(self.posted, [])

    def test_prontuario_fora_do_ar_alergia_fica_nao_verificada(self):
        self.post.side_effect = requests.exceptions.ConnectionError("down")
        ai = {"structured": {"subjective": "s", "objective": "", "assessment": "", "plan": "Dipirona 1g"}}
        with ai_returns(main.AI_OK, ai):
            r = self.post_note({"raw_text": "dipirona", "patient_id": "2"}).get_json()
        self.assertEqual(r["safety"]["allergy_check"], "not_done")
        self.assertEqual(r["rule_alerts"], [])

    def test_json_sem_structured_conta_como_falha(self):
        with ai_returns(main.AI_OK, {"qualquer": "coisa"}):
            r = self.post_note({"raw_text": "texto", "patient_id": "2"}).get_json()
        self.assertEqual(r["safety"]["ai_status"], "unparseable")
        self.assertEqual(r["structured"]["subjective"], "texto")


class EvolvePlan(Base):
    def test_ia_falhou_devolve_503_e_nenhum_plano(self):
        with ai_returns(main.AI_ERROR):
            resp = self.client.post("/api/copilot/evolve-plan", json={"action_type": "exame", "extra_info": "x"})
        self.assertEqual(resp.status_code, 503)
        body = resp.get_json()
        self.assertEqual(body["code"], "AI_UNAVAILABLE")
        self.assertNotIn("evolution", body)

    def test_ia_ok_devolve_evolucao(self):
        evo = {"evolution": {"objective": "o", "assessment": "a", "plan": "p"}}
        with ai_returns(main.AI_OK, evo):
            resp = self.client.post("/api/copilot/evolve-plan", json={"action_type": "exame", "extra_info": "x"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["evolution"]["plan"], "p")


class CallClaude(unittest.TestCase):
    def test_sem_chave_e_modo_demo_sem_texto(self):
        with mock.patch.object(main, "ANTHROPIC_API_KEY", "mock-key"):
            self.assertEqual(main.call_claude("s", "u"), (main.AI_DEMO, ""))

    def test_excecao_vira_status_de_erro_e_nao_texto(self):
        with mock.patch.object(main, "ANTHROPIC_API_KEY", "chave-de-teste"), \
                mock.patch.object(main.client.messages, "create", side_effect=RuntimeError("boom")):
            self.assertEqual(main.call_claude("s", "u"), (main.AI_ERROR, ""))

    def test_ignora_bloco_de_thinking(self):
        blocks = [mock.Mock(type="thinking", text="rascunho"), mock.Mock(type="text", text="resposta")]
        with mock.patch.object(main, "ANTHROPIC_API_KEY", "chave-de-teste"), \
                mock.patch.object(main.client.messages, "create", return_value=mock.Mock(content=blocks)):
            self.assertEqual(main.call_claude("s", "u"), (main.AI_OK, "resposta"))


if __name__ == "__main__":
    unittest.main()
