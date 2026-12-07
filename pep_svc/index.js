const fs = require('fs');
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
app.use(express.json({ limit: '256kb' }));

const PATIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// ─── Persistência simples de notas (PoC) ─────────────
const DATA_DIR = path.join(__dirname, 'data');
const NOTES_FILE = path.join(DATA_DIR, 'notes.json');
let notesByPatient = {};
try {
    if (fs.existsSync(NOTES_FILE)) {
        notesByPatient = JSON.parse(fs.readFileSync(NOTES_FILE, 'utf8')) || {};
    }
} catch (e) {
    notesByPatient = {};
}
function persistNotes() {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(NOTES_FILE, JSON.stringify(notesByPatient, null, 2));
    } catch (e) {
        console.error('[PEP_SVC] Falha ao persistir notas');
    }
}

// ─── Contexto do paciente (inclui notas salvas) ──────
app.get('/api/patients/:id/context', (req, res) => {
  const patientId = req.params.id;

  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }

  const patient = mockData[patientId];
  if (!patient) {
    return res.status(404).json({ error: "Paciente não encontrado." });
  }

  const payload = Object.assign({}, patient, { notes: notesByPatient[patientId] || [] });
  // Simula latência de rede para testar timeout do copilot (se necessário)
  setTimeout(() => res.json(payload), 200);
});

// ─── Listar notas salvas ─────────────────────────────
app.get('/api/patients/:id/notes', (req, res) => {
  const patientId = req.params.id;
  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }
  return res.json({ notes: notesByPatient[patientId] || [] });
});

// ─── Salvar nota SOAP no prontuário ──────────────────
app.post('/api/patients/:id/notes', (req, res) => {
  const patientId = req.params.id;
  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }

  const { structured, author, alerts, suggestions } = req.body || {};
  if (!structured || typeof structured !== 'object') {
    return res.status(400).json({ error: "Nota inválida." });
  }

  const cleanStructured = {};
  ['subjective', 'objective', 'assessment', 'plan'].forEach(k => {
    cleanStructured[k] = typeof structured[k] === 'string' ? structured[k].slice(0, 20000) : '';
  });

  const note = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    createdAt: new Date().toISOString(),
    author: typeof author === 'string' ? author.slice(0, 120) : 'medico',
    structured: cleanStructured,
    suggestions: Array.isArray(suggestions) ? suggestions.slice(0, 50) : [],
    alerts: Array.isArray(alerts) ? alerts.slice(0, 20) : []
  };

  if (!notesByPatient[patientId]) notesByPatient[patientId] = [];
  notesByPatient[patientId].push(note);
  persistNotes();

  return res.status(201).json({ ok: true, note });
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
