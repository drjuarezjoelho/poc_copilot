const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const mockData = require('./mockData');

const app = express();
const PORT = process.env.PEP_PORT || 3001;
app.disable('x-powered-by');

const corsOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

app.use(cors({
    origin: corsOrigins.length ? corsOrigins : false,
    credentials: true
}));
app.use(express.json({ limit: '50kb' }));

const PATIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// Main endpoint logic for PEP context
app.get('/api/patients/:id/context', (req, res) => {
  const patientId = req.params.id;

  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }

  const patient = mockData[patientId];
  if (!patient) {
    return res.status(404).json({ error: "Paciente não encontrado." });
  }

  // Simula latência de rede para testar timeout do copilot (se necessário)
  setTimeout(() => res.json(patient), 200);
});

// Handler genérico (sem vazar detalhes internos)
app.use((err, req, res, next) => {
  console.error('[PEP_SVC] Erro não tratado');
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'Erro interno.' });
});

app.listen(PORT, () => {
  console.log(`[PEP_SVC] Mock Prontuário Eletrônico rodando na porta ${PORT}`);
});
