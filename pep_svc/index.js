const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const seedData = require('./mockData');
const { checkAllergies } = require('./safety');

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
const DATA_DIR = process.env.PEP_DATA_DIR || path.join(__dirname, 'data');
const NOTES_FILE = path.join(DATA_DIR, 'notes.json');
const PATIENTS_FILE = path.join(DATA_DIR, 'patients.json');
const DOCUMENTS_FILE = path.join(DATA_DIR, 'documents.json');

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
let documentStore = readJson(DOCUMENTS_FILE, { counter: 0, docs: {} }) || { counter: 0, docs: {} };
if (typeof documentStore.counter !== 'number') documentStore.counter = 0;
if (!documentStore.docs) documentStore.docs = {};

const DOCUMENT_TYPES = {
    receituario_simples: 'Receituário',
    receita_controle_especial: 'Receita de Controle Especial',
    receita_antimicrobiano: 'Receita de Antimicrobiano',
    atestado: 'Atestado Médico',
    declaracao_comparecimento: 'Declaração de Comparecimento',
    relatorio: 'Relatório Médico',
    prescricao: 'Prescrição',
    internacao: 'Solicitação de Internação',
    pedido_exames: 'Pedido de Exames',
    laudo: 'Laudo Médico',
    sumario_alta: 'Sumário de Alta'
};
// Notificação de Receita A e B ficam DE FORA de propósito: são formulários oficiais,
// com numeração controlada pela autoridade sanitária. Um PDF com numeração própria
// teria aparência de notificação sem ser uma.

const DOC_PREFIX = {
    receituario_simples: 'REC', receita_controle_especial: 'RCE',
    receita_antimicrobiano: 'RAM', atestado: 'ATE',
    declaracao_comparecimento: 'DCL', relatorio: 'REL', prescricao: 'PRE',
    internacao: 'INT', pedido_exames: 'EXA', laudo: 'LAU', sumario_alta: 'SUM'
};

const PRESCRIPTION_TYPES = ['receituario_simples', 'receita_controle_especial', 'receita_antimicrobiano', 'prescricao'];

// Estados: rascunho -> emitido (assinatura à mão, no papel) | assinado_simulado.
// Não existe estado "assinado": este PoC não tem assinatura digital com validade.
const STATUS_DRAFT = 'rascunho';
const STATUS_ISSUED_MANUAL = 'emitido';
const STATUS_SIGNED_SIMULATED = 'assinado_simulado';

// Campos chegam do cliente: só texto e listas de objetos de texto, com limites.
function cleanFields(fields) {
    const out = {};
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return out;
    const str = (v, max) => (typeof v === 'string' || typeof v === 'number') ? String(v).slice(0, max) : '';
    Object.keys(fields).slice(0, 40).forEach(k => {
        if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) return;
        const v = fields[k];
        if (Array.isArray(v)) {
            out[k] = v.filter(it => it && typeof it === 'object' && !Array.isArray(it)).slice(0, 60).map(it => {
                const o = {};
                Object.keys(it).slice(0, 12).forEach(ik => {
                    if (/^[A-Za-z0-9_]{1,40}$/.test(ik)) o[ik] = str(it[ik], 500);
                });
                return o;
            });
        } else {
            const sv = str(v, 20000);
            if (sv) out[k] = sv;
        }
    });
    return out;
}

// Texto que descreve o que está sendo prescrito — é isto que a regra de alergia confere.
// Observações ficam de fora: é onde se escreve "alérgico a X", o que dispararia sempre.
function prescribedText(type, fields) {
    const parts = [];
    if (PRESCRIPTION_TYPES.includes(type)) {
        (Array.isArray(fields.items) ? fields.items : []).forEach(it => {
            parts.push(it.medicamento || '', it.apresentacao || '');
        });
        parts.push(fields.texto || '');
    }
    if (type === 'sumario_alta') parts.push(fields.medicacoes || '');
    return parts.filter(Boolean).join('\n');
}

// Mesma regra determinística usada nas notas (safety.js). Documento que não prescreve
// nada fica marcado como "não se aplica", em vez de "conferido".
function documentSafety(patientId, type, fields) {
    const text = prescribedText(type, fields);
    if (!PRESCRIPTION_TYPES.includes(type) && type !== 'sumario_alta') {
        return { ruleAlerts: [], safety: { allergyCheck: 'not_applicable', allergyCheckReason: 'Documento sem prescrição.', interactionCheck: 'not_done_by_rule' } };
    }
    return safetyFor(patientId, text);
}

function docHashInput(doc) {
    return { id: doc.id, seq: doc.seq, type: doc.type, patientId: doc.patient_id, fields: doc.fields, createdAt: doc.createdAt, signature: doc.signature || null };
}

function sha256(obj) {
    return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}
function seqLabel(type, seq) {
    const prefix = DOC_PREFIX[type] || 'DOC';
    return prefix + '-' + new Date().getFullYear() + '-' + String(seq).padStart(6, '0');
}
function persistDocuments() { writeJson(DOCUMENTS_FILE, documentStore); }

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

// ─── Checagem determinística de alergia ──────────────
// Resultado gravado junto da nota e recalculado a cada edição. Não depende da IA.
function safetyFor(patientId, planText) {
  const r = checkAllergies(getPatient(patientId), planText || '');
  return {
    ruleAlerts: r.alerts.map(a => a.message),
    safety: {
      allergyCheck: r.checked ? 'done' : 'not_done',
      allergyCheckReason: r.reason,
      allergiesOnRecord: r.allergiesOnRecord,
      interactionCheck: 'not_done_by_rule',
      checkedAt: new Date().toISOString()
    }
  };
}

// Usada pelo copilot ao estruturar a ditação, antes de a nota existir.
app.post('/api/patients/:id/safety-check', (req, res) => {
  const patientId = req.params.id;
  if (!PATIENT_ID_RE.test(patientId)) {
    return res.status(400).json({ error: "Identificador de paciente inválido." });
  }
  const text = (req.body || {}).text;
  if (typeof text !== 'string' || text.length > 40000) {
    return res.status(400).json({ error: "Texto inválido." });
  }
  return res.json(safetyFor(patientId, text));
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

  const checked = safetyFor(patientId, cleanStructured.plan);
  const note = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    version: 1,
    createdAt: new Date().toISOString(),
    author: typeof author === 'string' ? author.slice(0, 120) : 'medico',
    structured: cleanStructured,
    suggestions: Array.isArray(suggestions) ? suggestions.slice(0, 50) : [],
    // alerts = o que a IA disse na estruturação (enviado pelo cliente; informativo).
    // ruleAlerts = checagem determinística feita AQUI, sobre o plano efetivamente salvo.
    alerts: Array.isArray(alerts) ? alerts.filter(a => typeof a === 'string').map(a => a.slice(0, 1000)).slice(0, 20) : [],
    ruleAlerts: checked.ruleAlerts,
    safety: checked.safety,
    history: []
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
  const { structured, author } = req.body || {};
  if (!structured || typeof structured !== 'object') {
    return res.status(400).json({ error: "Nota inválida." });
  }
  if (typeof author !== 'string' || !author.trim()) {
    return res.status(400).json({ error: "Edição sem autor identificado." });
  }
  const cleanStructured = {};
  ['subjective', 'objective', 'assessment', 'plan'].forEach(k => {
    cleanStructured[k] = typeof structured[k] === 'string' ? structured[k].slice(0, 20000) : '';
  });

  const prev = list[idx];
  const prevStructured = prev.structured || {};
  const unchanged = ['subjective', 'objective', 'assessment', 'plan']
    .every(k => (prevStructured[k] || '') === cleanStructured[k]);
  if (unchanged) {
    return res.json({ ok: true, unchanged: true, note: prev });
  }

  // A versão anterior NUNCA é descartada: vai inteira para o histórico, com quem a
  // escreveu e quando. Os alertas de regra são recalculados sobre o plano novo.
  const prevVersion = prev.version || 1;
  const history = Array.isArray(prev.history) ? prev.history.slice() : [];
  history.push({
    version: prevVersion,
    structured: prevStructured,
    alerts: prev.alerts || [],
    ruleAlerts: prev.ruleAlerts || [],
    safety: prev.safety || null,
    author: prev.updatedBy || prev.author || '',
    savedAt: prev.updatedAt || prev.createdAt || null
  });

  const checked = safetyFor(patientId, cleanStructured.plan);
  list[idx] = Object.assign({}, prev, {
    version: prevVersion + 1,
    structured: cleanStructured,
    ruleAlerts: checked.ruleAlerts,
    safety: checked.safety,
    // Os alertas da IA referem-se à versão original; após edição ficam marcados.
    aiAlertsStale: true,
    history,
    updatedAt: new Date().toISOString(),
    updatedBy: author.trim().slice(0, 120)
  });
  notesByPatient[patientId] = list;
  writeJson(NOTES_FILE, notesByPatient);
  return res.json({ ok: true, note: list[idx] });
});

// ─── Documentos clínicos ─────────────────────────────
function professionalFrom(body) {
  const p = (body && body.professional) || {};
  const s = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  return { id: s(p.id, 64), name: s(p.name, 120), crm: s(p.crm, 60), specialty: s(p.specialty, 80) };
}

app.post('/api/patients/:id/documents', (req, res) => {
  const patientId = req.params.id;
  if (!PATIENT_ID_RE.test(patientId)) return res.status(400).json({ error: 'Paciente inválido.' });
  const patient = getPatient(patientId);
  if (!patient) return res.status(404).json({ error: 'Paciente não encontrado.' });

  const { type, fields, vias } = req.body || {};
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(DOCUMENT_TYPES, type)) {
    return res.status(400).json({ error: 'Tipo de documento inválido.' });
  }
  const author = professionalFrom(req.body);
  if (!author.id || !author.name) {
    return res.status(400).json({ error: 'Documento sem autor identificado.' });
  }
  const safeFields = cleanFields(fields);
  const checked = documentSafety(patientId, type, safeFields);
  documentStore.counter += 1;
  const seq = documentStore.counter;
  const id = 'doc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const createdAt = new Date().toISOString();
  const doc = {
    id, seq, seqLabel: seqLabel(type, seq), patient_id: patientId, type,
    typeLabel: DOCUMENT_TYPES[type],
    fields: safeFields,
    vias: vias === 2 ? 2 : 1,
    status: STATUS_DRAFT,
    // Quem redigiu: é este profissional que vai no cabeçalho do PDF, não quem o imprime.
    author: author.name,
    authorInfo: author,
    ruleAlerts: checked.ruleAlerts,
    safety: checked.safety,
    createdAt, updatedAt: createdAt, signature: null
  };
  doc.hash = sha256(docHashInput(doc));
  documentStore.docs[id] = doc;
  persistDocuments();
  return res.status(201).json({ ok: true, document: doc });
});

app.get('/api/patients/:id/documents', (req, res) => {
  const patientId = req.params.id;
  if (!PATIENT_ID_RE.test(patientId)) return res.status(400).json({ error: 'Paciente inválido.' });
  const docs = Object.values(documentStore.docs)
    .filter(d => d.patient_id === patientId)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return res.json({ documents: docs });
});

app.get('/api/documents/:docId', (req, res) => {
  const doc = documentStore.docs[req.params.docId];
  if (!doc) return res.status(404).json({ error: 'Documento não encontrado.' });
  return res.json({ document: doc });
});

app.put('/api/documents/:docId', (req, res) => {
  const doc = documentStore.docs[req.params.docId];
  if (!doc) return res.status(404).json({ error: 'Documento não encontrado.' });
  if (doc.status !== STATUS_DRAFT) return res.status(409).json({ error: 'Documento emitido não pode ser editado.' });
  const { fields, vias } = req.body || {};
  if (fields && typeof fields === 'object') doc.fields = cleanFields(fields);
  if (vias === 1 || vias === 2) doc.vias = vias;
  const checked = documentSafety(doc.patient_id, doc.type, doc.fields);
  doc.ruleAlerts = checked.ruleAlerts;
  doc.safety = checked.safety;
  doc.updatedAt = new Date().toISOString();
  doc.hash = sha256(docHashInput(doc));
  persistDocuments();
  return res.json({ ok: true, document: doc });
});

app.post('/api/documents/:docId/sign', (req, res) => {
  const doc = documentStore.docs[req.params.docId];
  if (!doc) return res.status(404).json({ error: 'Documento não encontrado.' });

  // Emitido uma vez, não se emite de novo: a assinatura não pode ser trocada depois.
  if (doc.status !== STATUS_DRAFT) {
    return res.status(409).json({ error: 'Documento já emitido. Não pode ser assinado de novo.', code: 'ALREADY_ISSUED' });
  }

  const signer = professionalFrom(req.body);
  if (!signer.id || !signer.name) {
    return res.status(400).json({ error: 'Assinatura sem signatário identificado.' });
  }
  // Só assina quem redigiu. Documento antigo, sem autor registrado, não pode ser emitido.
  const authorId = doc.authorInfo && doc.authorInfo.id;
  if (!authorId || authorId !== signer.id) {
    return res.status(403).json({ error: 'Só o profissional que redigiu o documento pode assiná-lo.', code: 'NOT_AUTHOR' });
  }

  // A checagem de alergia é refeita agora, sobre o que vai ser emitido.
  const checked = documentSafety(doc.patient_id, doc.type, doc.fields || {});
  doc.ruleAlerts = checked.ruleAlerts;
  doc.safety = checked.safety;
  const { mode, acknowledgeAlerts } = req.body || {};
  if (checked.ruleAlerts.length > 0 && acknowledgeAlerts !== true) {
    persistDocuments();
    return res.status(409).json({
      error: 'Há alerta de alergia neste documento. Confirme que está ciente para emitir.',
      code: 'ALLERGY_ALERT',
      ruleAlerts: checked.ruleAlerts
    });
  }

  const signMode = mode === 'digital' ? 'digital' : 'manual';
  const signedAt = new Date().toISOString();
  doc.status = signMode === 'digital' ? STATUS_SIGNED_SIMULATED : STATUS_ISSUED_MANUAL;
  doc.signature = {
    mode: signMode,
    // O provedor é decidido AQUI. O cliente não escolhe o que o documento afirma.
    provider: signMode === 'digital' ? 'simulado' : 'manuscrita',
    simulated: signMode === 'digital',
    signer,
    signedAt,
    acknowledgedAlerts: checked.ruleAlerts.length > 0 ? checked.ruleAlerts : [],
    tx_hash: (signMode === 'digital' ? 'SIMULADO-' : 'EMITIDO-') + Date.now().toString(16) + Math.random().toString(36).slice(2, 8)
  };
  doc.updatedAt = signedAt;
  doc.hash = sha256(docHashInput(doc));
  persistDocuments();
  return res.json({ ok: true, document: doc });
});

// Handler genérico (sem vazar detalhes internos)
app.use((err, req, res, next) => {
  console.error('[PEP_SVC] Erro não tratado');
  if (res.headersSent) return next(err);
  return res.status(500).json({ error: 'Erro interno.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`[PEP_SVC] Mock Prontuário Eletrônico rodando na porta ${PORT}`);
  });
}

module.exports = app;
