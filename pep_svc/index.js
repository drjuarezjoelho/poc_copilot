const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const seedData = require('./mockData');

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

// ─── Diretório de dados ──────────────────────────────
const DATA_DIR = path.join(__dirname, 'data');
const NOTES_FILE = path.join(DATA_DIR, 'notes.json');
const PATIENTS_FILE = path.join(DATA_DIR, 'patients.json');

function readJson(file, fallback) {
    try {
        if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) { /* ignore */ }
    return fallback;
}
function writeJson(file, obj) {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(obj, null, 2));
    } catch (e) {
        console.error('[PEP_SVC] Falha ao persistir dados');
    }
}

let notesByPatient = readJson(NOTES_FILE, {}) || {};
let createdPatients = readJson(PATIENTS_FILE, {}) || {};

function getPatient(id) {
    return createdPatients[id] || seedData[id] || null;
}
function allPatients() {
    return Object.assign({}, seedData, createdPatients);
}

// ─── Listar pacientes ────────────────────────────────
app.get('/api/patients', (req, res) => {
    const list = Object.values(allPatients()).map(p => ({
        id: p.id,
        name: p.name || '',
        age: p.age != null ? p.age : null,
        gender: p.gender || '',
        insurance: p.insurance || '',
        phone: p.phone || '',
        chiefComplaint: p.chiefComplaint || '',
        createdAt: p.createdAt || null
    }));
    return res.json({ patients: list });
});

// ─── Criar paciente (a partir da escuta assistida) ───
app.post('/api/patients', (req, res) => {
    const b = req.body || {};
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name) {
        return res.status(400).json({ error: 'Nome do paciente é obrigatório.' });
    }

    const toStr = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
    const toArr = (v, max, each) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, each)).slice(0, max) : []);

    let age = null;
    if (b.age != null && b.age !== '') {
        const n = parseInt(b.age, 10);
        if (!Number.isNaN(n) && n >= 0 && n <= 130) age = n;
    }

    const medsRaw = Array.isArray(b.medications) ? b.medications : [];
    const currentMedications = medsRaw
        .filter(m => typeof m === 'string' && m.trim())
        .map(m => ({ name: m.trim().slice(0, 120) }))
        .slice(0, 50);

    let id;
    do { id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); } while (getPatient(id));

    const patient = {
        id,
        name: name.slice(0, 200),
        age,
        gender: toStr(b.gender, 20),
        phone: toStr(b.phone, 40),
        insurance: toStr(b.insurance, 120),
        chiefComplaint: toStr(b.chiefComplaint, 300),
        conditions: toArr(b.conditions, 50, 120),
        allergies: toArr(b.allergies, 50, 120),
        currentMedications,
        history: toStr(b.history, 5000),
        recentEncounters: [],
        vitalSigns: {},
        createdAt: new Date().toISOString(),
        createdBy: toStr(b.author, 120)
    };

    createdPatients[id] = patient;
    writeJson(PATIENTS_FILE, createdPatients);
    return res.status(201).json({ ok: true, patient });
});

// ─── Contexto do paciente (inclui notas salvas) ──────
app.get('/api/patients/:id/context', (req, res) => {
  const patientId = req.params.id;

  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }

  const patient = getPatient(patientId);
  if (!patient) {
    return res.status(404).json({ error: "Paciente não encontrado." });
  }

  const payload = Object.assign({}, patient, { notes: notesByPatient[patientId] || [] });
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
  writeJson(NOTES_FILE, notesByPatient);

  return res.status(201).json({ ok: true, note });
});

// ─── Editar nota existente ───────────────────────────
app.put('/api/patients/:id/notes/:noteId', (req, res) => {
  const patientId = req.params.id;
  const noteId = req.params.noteId;
  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }
  const list = notesByPatient[patientId] || [];
  const idx = list.findIndex(n => n.id === noteId);
  if (idx === -1) {
    return res.status(404).json({ error: "Nota não encontrada." });
  }
  const { structured } = req.body || {};
  if (!structured || typeof structured !== 'object') {
    return res.status(400).json({ error: "Nota inválida." });
  }
  const cleanStructured = {};
  ['subjective', 'objective', 'assessment', 'plan'].forEach(k => {
    cleanStructured[k] = typeof structured[k] === 'string' ? structured[k].slice(0, 20000) : '';
  });
  list[idx] = Object.assign({}, list[idx], {
    structured: cleanStructured,
    updatedAt: new Date().toISOString()
  });
  notesByPatient[patientId] = list;
  writeJson(NOTES_FILE, notesByPatient);
  return res.json({ ok: true, note: list[idx] });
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
