const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const axios = require('axios');
const fs = require('fs');
const multer = require('multer');
const PDFDocument = require('pdfkit');
const sharp = require('sharp');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const { buildDocumentPdf, documentStamp } = require('./pdf_docs');
const {
    authenticate,
    authMiddleware,
    requireRole,
    verifyToken,
    extractToken,
    ROLES,
    PHI_ROLES,
    JWT_EXPIRES_IN
} = require('./auth');

const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');

const COPILOT_SVC_URL = process.env.COPILOT_SVC_URL || 'http://localhost:8000/api/copilot';
const PEP_BASE_URL = process.env.PEP_BASE_URL || 'http://localhost:3001/api';

const CLINIC = {
    name: process.env.CLINIC_NAME || 'HospitalCore',
    cnpj: process.env.CLINIC_CNPJ || '',
    address: process.env.CLINIC_ADDRESS || '',
    phone: process.env.CLINIC_PHONE || '',
    email: process.env.CLINIC_EMAIL || '',
    verifyBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:3000'
};
const EXAMS_DIR = path.join(__dirname, 'public', 'exams');
const DICOM_DIR = path.join(__dirname, 'public', 'dicom');

// Ensure exams directory exists
if (!fs.existsSync(EXAMS_DIR)) {
    fs.mkdirSync(EXAMS_DIR, { recursive: true });
}

// ─── Security headers (CSP compatível com CDNs e handlers inline usados no frontend) ──
// useDefaults:false evita que os defaults do helmet vazem (script-src-attr 'none'
// bloquearia onclick/onsubmit inline; upgrade-insecure-requests quebraria HTTP local).
app.use(helmet({
    contentSecurityPolicy: {
        useDefaults: false,
        directives: {
            defaultSrc: ["'self'"],
            baseUri: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", 'https://unpkg.com'],
            scriptSrcAttr: ["'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
            imgSrc: ["'self'", 'data:', 'blob:'],
            connectSrc: ["'self'"],
            workerSrc: ["'self'", 'blob:'],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"],
            formAction: ["'self'"]
        }
    },
    crossOriginResourcePolicy: { policy: 'same-origin' }
}));

// ─── CORS restrito (allowlist via CORS_ORIGIN; padrão = same-origin) ──
const corsOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
app.use(cors({
    origin: corsOrigins.length ? corsOrigins : false,
    credentials: true
}));

app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());

// ─── Helpers ──────────────────────────────────────────
const PATIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EXAMS_ROOT = path.resolve(EXAMS_DIR);

function isValidPatientId(id) {
    return typeof id === 'string' && PATIENT_ID_RE.test(id);
}

// Resolve o diretório do paciente garantindo que não escape de EXAMS_DIR (anti path traversal).
function safePatientDir(patientId) {
    if (!isValidPatientId(patientId)) return null;
    const dir = path.resolve(EXAMS_ROOT, patientId);
    if (dir !== EXAMS_ROOT && !dir.startsWith(EXAMS_ROOT + path.sep)) return null;
    return dir;
}

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas de login. Tente novamente em alguns minutos.' }
});

const phiContentGuard = [authMiddleware, requireRole(...PHI_ROLES)];

// ─── Fixed assets protegidos: DICOM e PDFs de exames exigem auth + perfil ──
app.use('/pacs/dicom', ...phiContentGuard, express.static(DICOM_DIR, { index: false, dotfiles: 'deny' }));
app.use('/exams', ...phiContentGuard, express.static(EXAMS_DIR, { index: false, dotfiles: 'deny' }));

// ─── Multer config for photo uploads ──────────────────
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 20 },
    fileFilter: (req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
        if (allowed.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Formato de arquivo não suportado.'));
        }
    }
});

// ═══════════════════════════════════════════════════════
// PUBLIC ROUTES (no auth)
// ═══════════════════════════════════════════════════════

// ─── Login ────────────────────────────────────────────
app.post('/api/auth/login', loginLimiter, (req, res) => {
    const { username, password } = req.body || {};

    if (!username || !password) {
        return res.status(400).json({ error: 'Usuário e senha são obrigatórios.' });
    }

    const result = authenticate(username, password);
    if (!result) {
        return res.status(401).json({ error: 'Credenciais inválidas.' });
    }

    res.cookie('hc_token', result.token, {
        httpOnly: true,
        sameSite: 'strict',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 8 * 60 * 60 * 1000,
        path: '/'
    });

    // O token também é devolvido para clientes de API (ex.: scripts de teste).
    // O frontend NÃO o armazena; usa o cookie HttpOnly.
    return res.json({ user: result.user, token: result.token });
});

// ─── Logout ───────────────────────────────────────────
app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('hc_token', { path: '/' });
    return res.json({ ok: true });
});

// ─── Verify token status ─────────────────────────────
app.get('/api/auth/verify', (req, res) => {
    const token = extractToken(req);
    if (!token) return res.status(401).json({ valid: false });
    const decoded = verifyToken(token);
    if (!decoded) return res.status(401).json({ valid: false });
    return res.json({ valid: true, user: decoded });
});

// ═══════════════════════════════════════════════════════
// PROTECTED ROUTES (require JWT)
// ═══════════════════════════════════════════════════════

// ─── Clinical Copilot: Summarize patient ──────────────
app.get('/api/gateway/copilot/summarize/:id', ...phiContentGuard, async (req, res) => {
    const patientId = req.params.id;
    if (!isValidPatientId(patientId)) {
        return res.status(400).json({ error: 'Identificador de paciente inválido.' });
    }
    try {
        console.log('[API_GW] Copilot summarize solicitado');
        const response = await axios.get(`${COPILOT_SVC_URL}/summarize/${encodeURIComponent(patientId)}`, { timeout: 15000 });
        return res.json(response.data);
    } catch (error) {
        const status = error.response ? error.response.status : 500;
        console.error('[API_GW] Erro no copilot summarize (status %s)', status);
        return res.status(status >= 400 && status < 600 ? status : 500).json({ error: 'Erro ao consultar o copilot clínico.' });
    }
});

// ─── Voice Structuring ────────────────────────────────
app.post('/api/gateway/voice-structure', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const rawText = req.body && req.body.raw_text;
        const rawPatientId = req.body && req.body.patient_id;
        if (typeof rawText !== 'string' || rawText.length === 0 || rawText.length > 20000) {
            return res.status(400).json({ error: 'Texto da ditação inválido.' });
        }
        const payload = { raw_text: rawText };
        if (typeof rawPatientId === 'string' && isValidPatientId(rawPatientId)) {
            payload.patient_id = rawPatientId;
        }
        console.log('[API_GW] Voice structure solicitado (grounded=%s)', Boolean(payload.patient_id));
        const response = await axios.post(`${COPILOT_SVC_URL}/structure-note`, payload, { timeout: 60000 });
        return res.json(response.data);
    } catch (error) {
        console.error('[API_GW] Erro ao estruturar voz');
        return res.status(500).json({ error: 'Erro ao estruturar a nota clínica.' });
    }
});

// ─── Evolve Plan ──────────────────────────────────────
app.post('/api/gateway/evolve-plan', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const { action_type, extra_info } = req.body || {};
        if (typeof action_type !== 'string' || action_type.length === 0 || action_type.length > 100) {
            return res.status(400).json({ error: 'Ação inválida.' });
        }
        if (typeof extra_info !== 'string' || extra_info.length === 0 || extra_info.length > 20000) {
            return res.status(400).json({ error: 'Informação clínica inválida.' });
        }
        console.log('[API_GW] Evolve plan solicitado');
        const response = await axios.post(`${COPILOT_SVC_URL}/evolve-plan`, { action_type, extra_info }, { timeout: 60000 });
        return res.json(response.data);
    } catch (error) {
        console.error('[API_GW] Erro ao evoluir plano');
        // IA indisponível: repassa a falha explícita (o frontend não altera A/P).
        const up = error.response;
        if (up && up.status === 503 && up.data && up.data.code === 'AI_UNAVAILABLE') {
            return res.status(503).json({ error: String(up.data.error || 'IA indisponível.'), code: 'AI_UNAVAILABLE' });
        }
        return res.status(500).json({ error: 'Erro ao evoluir o plano clínico.' });
    }
});

// ─── Sign Document (SIMULAÇÃO — NÃO é assinatura ICP-Brasil real) ───────
app.post('/api/gateway/sign-document', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const { provider, documentContent } = req.body || {};
        if (typeof documentContent !== 'string' || documentContent.length === 0) {
            return res.status(400).json({ success: false, error: 'Documento vazio.' });
        }
        console.log('[API_GW] Assinatura (simulada) solicitada');
        await new Promise(resolve => setTimeout(resolve, 800));
        return res.json({
            success: true,
            status: 'simulated',
            note: 'Assinatura SIMULADA para fins de demonstração. Não possui validade jurídica.',
            signer: req.user.name,
            timestamp: new Date().toISOString(),
            tx_hash: 'SIMULADO-' + Date.now().toString(16)
        });
    } catch (error) {
        return res.status(500).json({ error: 'Erro ao processar a assinatura.' });
    }
});

// ═══════════════════════════════════════════════════════
// EXAM UPLOAD (Photo → PDF)
// ═══════════════════════════════════════════════════════

app.post('/api/gateway/exams/upload', ...phiContentGuard, upload.array('photos', 20), async (req, res) => {
    try {
        const { patientId, examType } = req.body || {};

        if (!isValidPatientId(patientId)) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }
        if (typeof examType !== 'string' || examType.length === 0 || examType.length > 100) {
            return res.status(400).json({ error: 'examType inválido.' });
        }
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ error: 'Nenhuma foto enviada.' });
        }

        const patientDir = safePatientDir(patientId);
        if (!patientDir) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }

        console.log('[API_GW] Upload de %d foto(s) processado', req.files.length);

        if (!fs.existsSync(patientDir)) {
            fs.mkdirSync(patientDir, { recursive: true });
        }

        const timestamp = Date.now();
        const safeExamType = examType.replace(/[^a-zA-Z0-9_\-\u00C0-\u024F ]/g, '').replace(/\s+/g, '_').slice(0, 60);
        const pdfFilename = `${timestamp}_${safeExamType}.pdf`;
        const pdfPath = path.join(patientDir, pdfFilename);

        const doc = new PDFDocument({ autoFirstPage: false });
        const writeStream = fs.createWriteStream(pdfPath);
        doc.pipe(writeStream);

        for (let i = 0; i < req.files.length; i++) {
            const file = req.files[i];

            const optimized = await sharp(file.buffer)
                .resize(1800, 2400, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 85 })
                .toBuffer();

            doc.addPage({ size: 'A4', margin: 30 });

            doc.fontSize(10)
               .fillColor('#555')
               .text(`HospitalCore — Exame: ${examType}`, 30, 20)
               .text(`Paciente ID: ${patientId} | Data: ${new Date().toLocaleDateString('pt-BR')} | Pág. ${i + 1}/${req.files.length}`, 30, 35)
               .text(`Enviado por: ${req.user.name} (${req.user.role})`, 30, 50);

            doc.moveTo(30, 65).lineTo(565, 65).strokeColor('#ccc').stroke();

            doc.image(optimized, 30, 75, {
                fit: [535, 700],
                align: 'center',
                valign: 'center'
            });
        }

        doc.end();

        await new Promise((resolve, reject) => {
            writeStream.on('finish', resolve);
            writeStream.on('error', reject);
        });

        const pdfUrl = `/exams/${patientId}/${pdfFilename}`;
        const stats = fs.statSync(pdfPath);

        return res.json({
            success: true,
            pdf: {
                filename: pdfFilename,
                url: pdfUrl,
                examType: examType,
                pages: req.files.length,
                size: stats.size,
                uploadedBy: req.user.name,
                uploadedAt: new Date().toISOString()
            }
        });
    } catch (error) {
        console.error('[API_GW] Erro no upload de exames');
        return res.status(500).json({ error: 'Erro ao processar o upload do exame.' });
    }
});

// ─── List patient exams ───────────────────────────────
app.get('/api/gateway/exams/:patientId', ...phiContentGuard, (req, res) => {
    const patientId = req.params.patientId;
    const patientDir = safePatientDir(patientId);
    if (!patientDir) {
        return res.status(400).json({ error: 'patientId inválido.' });
    }

    if (!fs.existsSync(patientDir)) {
        return res.json({ exams: [] });
    }

    const files = fs.readdirSync(patientDir)
        .filter(f => f.endsWith('.pdf'))
        .map(f => {
            const stats = fs.statSync(path.join(patientDir, f));
            const parts = f.replace('.pdf', '').split('_');
            const ts = parseInt(parts[0], 10);
            const examType = parts.slice(1).join(' ');

            return {
                filename: f,
                url: `/exams/${patientId}/${f}`,
                examType: examType,
                uploadedAt: new Date(ts).toISOString(),
                size: stats.size
            };
        })
        .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

    return res.json({ exams: files });
});

// ═══════════════════════════════════════════════════════

// ─── Pacientes: listar ───────────────────────────────
app.get('/api/gateway/patients', ...phiContentGuard, async (req, res) => {
    try {
        const resp = await axios.get(`${PEP_BASE_URL}/patients`, { timeout: 10000 });
        return res.json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao listar pacientes');
        return res.status(500).json({ error: 'Erro ao listar pacientes.' });
    }
});

// ─── Pacientes: extrair cabeçalho da ditação (IA) ────
app.post('/api/gateway/patients/parse', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const rawText = req.body && req.body.raw_text;
        if (typeof rawText !== 'string' || rawText.length === 0 || rawText.length > 20000) {
            return res.status(400).json({ error: 'Texto da ditação inválido.' });
        }
        const resp = await axios.post(`${COPILOT_SVC_URL}/parse-patient`, { raw_text: rawText }, { timeout: 60000 });
        return res.json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao extrair cadastro');
        return res.status(500).json({ error: 'Erro ao extrair os dados do paciente.' });
    }
});

// ─── Pacientes: criar ────────────────────────────────
app.post('/api/gateway/patients', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const b = req.body || {};
        if (typeof b.name !== 'string' || !b.name.trim()) {
            return res.status(400).json({ error: 'Nome do paciente é obrigatório.' });
        }
        const payload = {
            name: b.name,
            age: b.age,
            gender: b.gender,
            phone: b.phone,
            insurance: b.insurance,
            chiefComplaint: b.chiefComplaint,
            conditions: Array.isArray(b.conditions) ? b.conditions : [],
            allergies: Array.isArray(b.allergies) ? b.allergies : [],
            medications: Array.isArray(b.medications) ? b.medications : [],
            history: b.history,
            author: req.user.name
        };
        const resp = await axios.post(`${PEP_BASE_URL}/patients`, payload, { timeout: 10000 });
        return res.status(201).json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao criar paciente');
        return res.status(500).json({ error: 'Erro ao criar o paciente.' });
    }
});

// ─── Listar notas do paciente (gateway) ──────────────
app.get('/api/gateway/notes/:patientId', ...phiContentGuard, async (req, res) => {
    try {
        const patientId = req.params.patientId;
        if (!isValidPatientId(patientId)) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }
        const resp = await axios.get(`${PEP_BASE_URL}/patients/${encodeURIComponent(patientId)}/notes`, { timeout: 10000 });
        return res.json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao carregar notas');
        return res.status(500).json({ error: 'Erro ao carregar as notas.' });
    }
});

// ─── Salvar nota SOAP no prontuário (PEP) ────────────
app.post('/api/gateway/notes', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const { patient_id, structured, suggestions, alerts } = req.body || {};
        if (!isValidPatientId(patient_id)) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }
        if (!structured || typeof structured !== 'object') {
            return res.status(400).json({ error: 'Nota inválida.' });
        }
        const clean = {};
        ['subjective', 'objective', 'assessment', 'plan'].forEach(k => {
            clean[k] = typeof structured[k] === 'string' ? structured[k].slice(0, 20000) : '';
        });
        if (!clean.subjective && !clean.objective && !clean.assessment && !clean.plan) {
            return res.status(400).json({ error: 'Nota vazia.' });
        }
        const resp = await axios.post(`${PEP_BASE_URL}/patients/${encodeURIComponent(patient_id)}/notes`, {
            structured: clean,
            author: req.user.name,
            alerts: Array.isArray(alerts) ? alerts.slice(0, 20) : [],
            suggestions: Array.isArray(suggestions) ? suggestions.slice(0, 50) : []
        }, { timeout: 10000 });
        return res.status(201).json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao salvar nota no prontuário');
        return res.status(500).json({ error: 'Erro ao salvar a nota no prontuário.' });
    }
});

// ─── Editar nota existente (gateway) ─────────────────
app.put('/api/gateway/notes/:patientId/:noteId', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const { patientId, noteId } = req.params;
        if (!isValidPatientId(patientId)) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }
        if (typeof noteId !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(noteId)) {
            return res.status(400).json({ error: 'noteId inválido.' });
        }
        const structured = (req.body || {}).structured;
        if (!structured || typeof structured !== 'object') {
            return res.status(400).json({ error: 'Nota inválida.' });
        }
        const clean = {};
        ['subjective', 'objective', 'assessment', 'plan'].forEach(k => {
            clean[k] = typeof structured[k] === 'string' ? structured[k].slice(0, 20000) : '';
        });
        const resp = await axios.put(`${PEP_BASE_URL}/patients/${encodeURIComponent(patientId)}/notes/${encodeURIComponent(noteId)}`, { structured: clean, author: req.user.name }, { timeout: 10000 });
        return res.json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao atualizar nota');
        return res.status(500).json({ error: 'Erro ao atualizar a nota.' });
    }
});

// ═══ Documentos clínicos ═══════════════════════════════
// Quem redige e quem assina é sempre o usuário do token — nunca um campo do corpo.
function professionalOf(user) {
    return {
        id: String(user.sub || ''),
        name: user.name || '',
        crm: user.crm || '',
        specialty: user.specialty || ''
    };
}

function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Recusa do prontuário (400/403/404/409) chega ao cliente como recusa, não como erro 500.
function relayPepRefusal(error, res) {
    const r = error && error.response;
    if (r && [400, 403, 404, 409].includes(r.status) && r.data && typeof r.data === 'object') {
        res.status(r.status).json(r.data);
        return true;
    }
    return false;
}

app.post('/api/gateway/documents', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const { patient_id, type, fields, vias } = req.body || {};
        if (!isValidPatientId(patient_id)) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }
        if (typeof type !== 'string' || !type) {
            return res.status(400).json({ error: 'Tipo de documento inválido.' });
        }
        const payload = {
            type,
            fields: (fields && typeof fields === 'object') ? fields : {},
            vias: vias === 2 ? 2 : 1,
            professional: professionalOf(req.user)
        };
        const resp = await axios.post(`${PEP_BASE_URL}/patients/${encodeURIComponent(patient_id)}/documents`, payload, { timeout: 10000 });
        return res.status(201).json(resp.data);
    } catch (error) {
        if (relayPepRefusal(error, res)) return;
        console.error('[API_GW] Erro ao criar documento');
        return res.status(500).json({ error: 'Erro ao criar o documento.' });
    }
});

app.get('/api/gateway/documents/:patientId', ...phiContentGuard, async (req, res) => {
    try {
        const pid = req.params.patientId;
        if (!isValidPatientId(pid)) {
            return res.status(400).json({ error: 'patientId inválido.' });
        }
        const resp = await axios.get(`${PEP_BASE_URL}/patients/${encodeURIComponent(pid)}/documents`, { timeout: 10000 });
        return res.json(resp.data);
    } catch (error) {
        console.error('[API_GW] Erro ao listar documentos');
        return res.status(500).json({ error: 'Erro ao listar documentos.' });
    }
});

app.post('/api/gateway/documents/:docId/sign', authMiddleware, requireRole(ROLES.MEDICO), async (req, res) => {
    try {
        const docId = req.params.docId;
        if (!/^[A-Za-z0-9]{1,40}$/.test(docId)) {
            return res.status(400).json({ error: 'docId inválido.' });
        }
        const { mode, acknowledgeAlerts } = req.body || {};
        // "provider" não é repassado: o que o documento afirma sobre a assinatura é
        // decidido pelo prontuário, não pelo navegador.
        const payload = {
            mode: mode === 'digital' ? 'digital' : 'manual',
            acknowledgeAlerts: acknowledgeAlerts === true,
            professional: professionalOf(req.user)
        };
        const resp = await axios.post(`${PEP_BASE_URL}/documents/${encodeURIComponent(docId)}/sign`, payload, { timeout: 10000 });
        return res.json(resp.data);
    } catch (error) {
        if (relayPepRefusal(error, res)) return;
        console.error('[API_GW] Erro ao assinar documento');
        return res.status(500).json({ error: 'Erro ao assinar o documento.' });
    }
});

app.get('/api/gateway/documents/:docId/pdf', ...phiContentGuard, async (req, res) => {
    try {
        const docId = req.params.docId;
        if (!/^[A-Za-z0-9]{1,40}$/.test(docId)) {
            return res.status(400).json({ error: 'docId inválido.' });
        }
        const dresp = await axios.get(`${PEP_BASE_URL}/documents/${encodeURIComponent(docId)}`, { timeout: 10000 });
        const doc = dresp.data && dresp.data.document;
        if (!doc) return res.status(404).json({ error: 'Documento não encontrado.' });

        let patient = null;
        try {
            const presp = await axios.get(`${PEP_BASE_URL}/patients/${encodeURIComponent(doc.patient_id)}/context`, { timeout: 10000 });
            patient = presp.data;
        } catch (_) { /* segue sem dados extras do paciente */ }

        // O profissional impresso sai do próprio documento (quem assinou; senão, quem redigiu).
        // Quem está baixando o PDF não entra nele.
        const buf = await buildDocumentPdf({ doc, patient, clinic: CLINIC });

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${String(doc.seqLabel || doc.id).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf"`);
        return res.send(buf);
    } catch (error) {
        if (error && error.response && error.response.status === 404) {
            return res.status(404).json({ error: 'Documento não encontrado.' });
        }
        console.error('[API_GW] Erro ao gerar PDF');
        return res.status(500).json({ error: 'Erro ao gerar o PDF.' });
    }
});

// Destino do QR. Esta página NÃO verifica autenticidade: só mostra o que está registrado
// neste sistema de demonstração, e diz isso.
app.get('/verify/:docId', async (req, res) => {
    try {
        if (!/^[A-Za-z0-9]{1,40}$/.test(req.params.docId)) {
            return res.status(404).type('text/plain').send('Documento não encontrado.');
        }
        const dresp = await axios.get(`${PEP_BASE_URL}/documents/${encodeURIComponent(req.params.docId)}`, { timeout: 8000 });
        const doc = dresp.data && dresp.data.document;
        if (!doc) return res.status(404).type('text/plain').send('Documento não encontrado.');
        const st = documentStamp(doc);
        const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Registro de documento</title></head>
<body style="font-family:system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem;color:#0f172a">
<h2 style="color:#1E3A5F">Registro de documento</h2>
<p style="border:2px solid #b91c1c;color:#b91c1c;padding:.6rem .8rem;font-weight:700">Sistema de demonstração. Esta página não comprova autenticidade nem validade jurídica do documento.</p>
<p><strong>${escapeHtml(doc.typeLabel || doc.type)}</strong> — ${escapeHtml(doc.seqLabel || doc.id)}</p>
<p>Situação: <strong>${escapeHtml(st.statusLabel)}</strong></p>
<p>Registrado em: ${escapeHtml(new Date(doc.createdAt).toLocaleString('pt-BR'))}</p>
<p style="word-break:break-all;font-size:.85rem;color:#475569">Hash do registro: ${escapeHtml(doc.hash)}</p>
</body></html>`;
        return res.type('html').send(html);
    } catch (_) {
        return res.status(404).type('text/plain').send('Documento não encontrado.');
    }
});

// Serve frontend (web_prof) — assets públicos do app
app.use(express.static(path.join(__dirname, '..', 'web_prof')));

// Handler genérico de erros (sem vazar detalhes internos)
app.use((err, req, res, next) => {
    console.error('[API_GW] Erro não tratado:', err && err.name ? err.name : 'unknown');
    if (res.headersSent) return next(err);
    return res.status(500).json({ error: 'Erro interno.' });
});

app.listen(PORT, () => {
    console.log(`[API_GW] API Gateway BFF rodando na porta ${PORT}`);
    console.log('[API_GW] JWT expira em ' + JWT_EXPIRES_IN + '. Autenticação por cookie HttpOnly.');
});
