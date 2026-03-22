const express = require('express');
const cors = require('cors');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = 3000;

const COPILOT_SVC_URL = 'http://localhost:8000/api/copilot';

app.use(cors());
app.use(express.json());
app.use('/pacs', express.static(path.join(__dirname, 'public')));

app.get('/api/gateway/copilot/summarize/:id', async (req, res) => {
    try {
        const patientId = req.params.id;
        const response = await axios.get(`${COPILOT_SVC_URL}/summarize/${patientId}`);
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        return res.status(status).json({ error: "Erro no Gateway de API." });
    }
});

app.post('/api/gateway/voice-structure', async (req, res) => {
    try {
        const response = await axios.post(`${COPILOT_SVC_URL}/structure-note`, req.body);
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        return res.status(status).json({ error: "Erro no Gateway de API ao estruturar voz." });
    }
});

app.post('/api/gateway/evolve-plan', async (req, res) => {
    try {
        const response = await axios.post(`${COPILOT_SVC_URL}/evolve-plan`, req.body);
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        return res.status(status).json({ error: "Erro no Gateway de API ao evoluir plant." });
    }
});

app.post('/api/gateway/sign-document', async (req, res) => {
    try {
        const { provider, documentContent } = req.body;
        console.log(`[API_GW] Solicitando assinatura nuvem. Provedor selecionado: ${provider}`);
        
        // Simulação de latência de comunicação OAuth com Certificadoras
        await new Promise(resolve => setTimeout(resolve, 2500));
        
        if(!documentContent) {
            return res.status(400).json({ success: false, error: "Documento vazio."});
        }
        
        return res.json({
            success: true,
            status: "signed",
            timestamp: new Date().toISOString(),
            tx_hash: "0x" + Math.random().toString(16).slice(2, 42) + " (ICP-Brasil Assinado)"
        });
    } catch (error) {
        return res.status(500).json({ error: "Erro ao comunicar com a certificadora em nuvem." });
    }
});

app.listen(PORT, () => {
    console.log(`[API_GW] API Gateway BFF rodando na porta ${PORT}`);
});
