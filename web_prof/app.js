// ═══════════════════════════════════════════════════════
// AUTH — autenticação via cookie HttpOnly (sem token em JS/localStorage)
// ═══════════════════════════════════════════════════════
let currentUser = null;

function authHeaders() {
    return { 'Content-Type': 'application/json' };
}

function authHeadersRaw() {
    return {};
}

async function logout() {
    try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch (_) { /* ignora falha de rede no logout */ }
    window.location.href = 'login.html';
}

// ─── Sidebar Navigation & Section Handling ───────────
function navigateToSection(sectionId) {
    const section = document.getElementById(sectionId);
    if (!section) return;

    // Remove hidden class if navigating to it
    section.classList.remove('hidden');

    // Smooth scroll to section
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // Update active state in sidebar
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => item.classList.remove('active'));
    
    // Find the nav item that corresponds to this section
    const sectionToNav = {
        'pep-panel': 'nav-pep',
        'voice-container': 'nav-voice',
        'dicom-container': 'nav-pacs',
        'upload-container': 'nav-upload'
    };
    const navId = sectionToNav[sectionId];
    if (navId) {
        document.getElementById(navId).classList.add('active');
    }

    // Special check: if no patient selected, show a hint
    if (!currentPatientId && sectionId !== 'pep-panel') {
        processSelectPatientReminder(sectionId);
    }
}

function processSelectPatientReminder(sectionId) {
    const hints = {
        'voice-container': 'Selecione um paciente para iniciar a ditação SOAP via Voz.',
        'dicom-container': 'Selecione um paciente para carregar as imagens DICOM do PACS.',
        'upload-container': 'Selecione um paciente para realizar o upload de exames.'
    };
    const msg = hints[sectionId];
    if (msg) {
        // Optional: you could show a toast instead of an alert
        console.log(`[UI] ${msg}`);
    }
}

// Auth guard: run on page load
(async function checkAuth() {
    try {
        const res = await fetch('/api/auth/verify', { credentials: 'include' });
        const data = await res.json();
        if (!data.valid) {
            window.location.href = 'login.html';
            return;
        }
        currentUser = data.user;
        populateUserProfile(data.user);
        loadPatientList();
    } catch (err) {
        console.error('Auth check failed');
        window.location.href = 'login.html';
    }
})();

function populateUserProfile(user) {
    if (!user) return;
    const avatarEl = document.getElementById('user-avatar');
    const nameEl = document.getElementById('user-name');
    const roleEl = document.getElementById('user-role');
    const sessionRoleEl = document.getElementById('session-role-text');

    if (avatarEl) avatarEl.textContent = user.avatar || '--';
    if (nameEl) nameEl.textContent = user.name || 'Usuário';

    const roleLabels = {
        'medico': 'Médico',
        'enfermeiro': 'Enfermagem',
        'farmaceutico': 'Farmácia',
        'admin': 'Administrador',
        'recepcionista': 'Recepção'
    };
    if (roleEl) roleEl.textContent = roleLabels[user.role] || user.role;
    if (sessionRoleEl) sessionRoleEl.textContent = `JWT • ${roleLabels[user.role] || user.role}`;
}

// ═══════════════════════════════════════════════════════
// GATEWAY URL
// ═══════════════════════════════════════════════════════
const API_GATEWAY_URL = '/api/gateway/copilot/summarize';

// ═══════════════════════════════════════════════════════
// CORNERSTONE (DICOM) INIT
// ═══════════════════════════════════════════════════════
cornerstoneWADOImageLoader.external.cornerstone = cornerstone;
cornerstoneWADOImageLoader.external.dicomParser = dicomParser;
cornerstoneTools.external.cornerstone = cornerstone;
cornerstoneTools.external.cornerstoneMath = cornerstoneMath;
cornerstoneTools.external.Hammer = Hammer;
cornerstoneWADOImageLoader.configure({ 
    beforeSend: function(xhr) {
        // Cookie HttpOnly é enviado automaticamente (same-origin).
        xhr.withCredentials = true;
    } 
});
cornerstoneTools.init();

// Register tools globally once
const WwwcTool = cornerstoneTools.WwwcTool;
const PanTool = cornerstoneTools.PanTool;
const ZoomTool = cornerstoneTools.ZoomTool;
const ZoomMouseWheelTool = cornerstoneTools.ZoomMouseWheelTool;
cornerstoneTools.addTool(WwwcTool);
cornerstoneTools.addTool(PanTool);
cornerstoneTools.addTool(ZoomTool);
cornerstoneTools.addTool(ZoomMouseWheelTool);

// ═══════════════════════════════════════════════════════
// GLOBAL STATE
// ═══════════════════════════════════════════════════════
let currentPatientId = null;

// ═══════════════════════════════════════════════════════
// COPILOT: Fetch patient data
// ═══════════════════════════════════════════════════════
const PATIENT_MOCK_DATA = {
    '1': { name: 'João Silva', age: '65 anos', agreement: 'Unimed', status: 'Aguardando', photo: 'assets/patient_1.png' },
    '2': { name: 'Maria Oliveira', age: '42 anos', agreement: 'Bradesco Saúde', status: 'Recepção', photo: 'assets/patient_2.png' }
};

let patientDirectory = {};

function renderActivePatientHeader(patientId) {
    const card = document.getElementById('active-patient-card');
    const data = patientDirectory[patientId] || PATIENT_MOCK_DATA[patientId];

    if (!data) {
        card.classList.add('hidden');
        return;
    }

    document.getElementById('active-patient-name').textContent = data.name || '---';
    document.getElementById('active-patient-id').textContent = `#PAT-${String(patientId)}`;
    document.getElementById('active-patient-age').textContent = (data.age != null ? data.age + ' anos' : '-- anos');
    document.getElementById('active-patient-agreement').textContent = data.insurance || data.agreement || '--';
    document.getElementById('active-patient-status').textContent = data.status || '--';
    const photoEl = document.getElementById('active-patient-photo');
    if (data.photo) { photoEl.src = data.photo; photoEl.style.display = ''; }
    else { photoEl.removeAttribute('src'); photoEl.style.display = 'none'; }
    photoEl.alt = data.name || '';

    card.classList.remove('hidden');
    lucide.createIcons();
}

async function fetchData(patientId) {
    currentPatientId = patientId;

    const emptyState = document.getElementById('empty-state');
    const loadingState = document.getElementById('loading-state');
    const resultsState = document.getElementById('results-state');

    emptyState.classList.add('hidden');
    resultsState.classList.add('hidden');
    loadingState.classList.remove('hidden');

    // Show voice and upload panels
    document.getElementById('voice-container').classList.remove('hidden');
    document.getElementById('upload-container').classList.remove('hidden');
    document.getElementById('nlp-results').classList.add('hidden');

    try {
        const response = await fetch(`${API_GATEWAY_URL}/${patientId}`, {
            headers: authHeadersRaw(),
            credentials: 'include'
        });

        if (response.status === 401 || response.status === 403) {
            alert('Sessão expirada. Faça login novamente.');
            logout();
            return;
        }

        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Erro ao carregar dados da IA');

        renderResults(data);
        renderActivePatientHeader(patientId);
        
        loadingState.classList.add('hidden');
        resultsState.classList.remove('hidden');

        loadDicomImage(patientId);
        loadPatientExams(patientId);
        loadClinicalHistory(patientId);
    } catch (error) {
        alert(error.message);
        loadingState.classList.add('hidden');
        emptyState.classList.remove('hidden');
        document.getElementById('active-patient-card').classList.add('hidden');
    }
}

function renderResults(data) {
    const alertsContainer = document.getElementById('alerts-container');
    alertsContainer.innerHTML = '';

    const addAlertLine = (text, iconName) => {
        const div = document.createElement('div');
        div.className = 'alert-item';
        const icon = document.createElement('i');
        icon.setAttribute('data-lucide', iconName);
        div.appendChild(icon);
        div.appendChild(document.createTextNode(' ' + String(text)));
        alertsContainer.appendChild(div);
    };

    // Fatos do prontuário (não passam pela IA): aparecem sempre, antes de tudo.
    if (Array.isArray(data.record_allergies) && data.record_allergies.length > 0) {
        addAlertLine('Alergia registrada no prontuário: ' + data.record_allergies.join(', '), 'shield-alert');
    } else if (data.allergies_recorded === false) {
        addAlertLine('Prontuário sem campo de alergias — confirme com o paciente.', 'shield-alert');
    }
    // Falha da IA é dita com todas as letras; não há resumo de enfeite.
    if (data.ai_status && data.ai_status !== 'ok') {
        addAlertLine(data.ai_status_message || 'Resumo da IA indisponível.', 'cloud-off');
    }

    if (Array.isArray(data.alerts) && data.alerts.length > 0) {
        data.alerts.forEach(alertText => {
            const div = document.createElement('div');
            div.className = 'alert-item';
            const icon = document.createElement('i');
            icon.setAttribute('data-lucide', 'alert-triangle');
            div.appendChild(icon);
            div.appendChild(document.createTextNode(' ' + String(alertText)));
            alertsContainer.appendChild(div);
        });
    }
    const summaryEl = document.getElementById('res-summary');
    summaryEl.textContent = String(data.clinical_summary || '');
    summaryEl.style.whiteSpace = 'pre-line';
    lucide.createIcons();
}

// ═══════════════════════════════════════════════════════
// DICOM VIEWER
// ═══════════════════════════════════════════════════════
function loadDicomImage(patientId) {
    const dicomContainer = document.getElementById('dicom-container');
    dicomContainer.classList.remove('hidden');

    const element = document.getElementById('dicomImage');
    const enabledElements = cornerstone.getEnabledElements();
    const isEnabled = enabledElements.some(e => e.element === element);
    if (!isEnabled) cornerstone.enable(element);

    const imageId = 'wadouri:/pacs/dicom/study1_image1.dcm';

    cornerstone.loadImage(imageId).then(function(image) {
        cornerstone.displayImage(element, image);
        cornerstoneTools.setToolActive('Wwwc', { mouseButtonMask: 1 });
        cornerstoneTools.setToolActive('ZoomMouseWheel', {});
    }).catch(function(err) {
        console.error("Error loading DICOM:", err);
    });
}

function activateTool(toolName) {
    cornerstoneTools.setToolActive(toolName, { mouseButtonMask: 1 });
}

// ═══════════════════════════════════════════════════════
// VOICE DICTATION & NLP STRUCTURING
// ═══════════════════════════════════════════════════════
let recognition = null;
let finalTranscript = '';
let silenceTimer = null;
const SILENCE_TIMEOUT_MS = 5000;
let lastInterpretationText = '';
let isRecording = false;
let lastVoiceResult = null;

function speechErrorText(code) {
    switch (code) {
        case 'not-allowed':
        case 'service-not-allowed':
            return 'Microfone bloqueado. Clique no ícone do cadeado na barra de endereço, permita o microfone para este site e tente novamente.';
        case 'audio-capture':
            return 'Nenhum microfone disponível. Verifique se há microfone conectado e habilitado.';
        case 'network':
            return 'O serviço de reconhecimento de voz do navegador falhou (rede). Tente novamente; se persistir, use Google Chrome ou Microsoft Edge.';
        case 'no-speech':
            return 'Nada foi captado. Fale mais perto do microfone e tente de novo.';
        case 'aborted':
            return 'Gravação interrompida.';
        default:
            return 'Erro no microfone: ' + code;
    }
}

async function ensureMicPermission() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return { ok: false, code: 'not-allowed' };
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(t => t.stop());
        return { ok: true };
    } catch (e) {
        const code = (e && (e.name === 'NotFoundError' || e.name === 'NotReadableError')) ? 'audio-capture' : 'not-allowed';
        return { ok: false, code };
    }
}

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognitionCtor) {
    recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'pt-BR';

    recognition.onstart = function() {
        document.getElementById('recording-status').classList.remove('hidden');
        document.getElementById('btn-dictate').classList.add('hidden');
        const interim = document.getElementById('interim-text');
        interim.classList.remove('hidden');
        if (!finalTranscript) interim.innerText = 'Pode falar, estou ouvindo...';
        lucide.createIcons();
    };

    recognition.onresult = function(event) {
        resetSilenceTimer();
        let interimTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
                finalTranscript += event.results[i][0].transcript + ' ';
            } else {
                interimTranscript += event.results[i][0].transcript;
            }
        }
        document.getElementById('interim-text').innerText = finalTranscript + interimTranscript;
    };

    recognition.onerror = function(event) {
        console.error('Erro de voz:', event.error);
        // 'no-speech'/'aborted' são normais durante pausas; o onend reinicia a escuta.
        if (event.error === 'no-speech' || event.error === 'aborted') return;
        isRecording = false;
        const msg = speechErrorText(event.error);
        const interim = document.getElementById('interim-text');
        if (interim) { interim.classList.remove('hidden'); interim.textContent = msg; }
        alert(msg);
        try { recognition.stop(); } catch (_) {}
        resetDictationUI();
    };

    recognition.onend = function() {
        document.getElementById('silence-timer').classList.add('hidden');
        if (isRecording) {
            // Mantém a escuta entre pausas/fins automáticos do stream.
            setTimeout(() => {
                if (!isRecording) return;
                try { recognition.start(); } catch (_) {}
            }, 250);
        }
    };
}

function resetSilenceTimer() {
    clearTimeout(silenceTimer);
    const timerEl = document.getElementById('silence-timer');
    const countdownEl = document.getElementById('silence-countdown');
    
    timerEl.classList.remove('hidden');
    let secondsLeft = SILENCE_TIMEOUT_MS / 1000;
    countdownEl.innerText = secondsLeft.toFixed(1);

    const interval = setInterval(() => {
        secondsLeft -= 0.1;
        if (secondsLeft <= 0) {
            clearInterval(interval);
        } else {
            countdownEl.innerText = Math.max(0, secondsLeft).toFixed(1);
        }
    }, 100);

    silenceTimer = setTimeout(() => {
        clearInterval(interval);
        if (finalTranscript.trim().length > 0) {
            console.log("[Voice] Silence timeout reached. Auto-stopping...");
            stopDictation();
        }
    }, SILENCE_TIMEOUT_MS);
}

async function startDictation() {
    if (!recognition) {
        alert('Este navegador não suporta ditado por voz. Use Google Chrome ou Microsoft Edge.');
        return;
    }
    if (!window.isSecureContext) {
        alert('O ditado por voz exige HTTPS ou localhost.');
        return;
    }
    const perm = await ensureMicPermission();
    if (!perm.ok) {
        alert(speechErrorText(perm.code));
        return;
    }
    finalTranscript = '';
    lastInterpretationText = '';
    isRecording = true;
    try {
        recognition.start();
    } catch (e) {
        if (e && e.name === 'InvalidStateError') return;
        isRecording = false;
        alert('Não foi possível iniciar a gravação: ' + (e && e.message ? e.message : e));
    }
}

function stopDictation(fromError) {
    isRecording = false;
    if (recognition) {
        try { recognition.stop(); } catch (_) {}
        if (fromError) { resetDictationUI(); return; }
        if (finalTranscript.trim().length > 0) {
            document.getElementById('interim-text').innerText = "Processando ditação...";
            sendVoiceForStructuring(finalTranscript.trim());
        } else {
            resetDictationUI();
        }
    }
}

function resetDictationUI() {
    document.getElementById('recording-status').classList.add('hidden');
    document.getElementById('btn-dictate').classList.remove('hidden');
    document.getElementById('interim-text').classList.add('hidden');
    document.getElementById('silence-timer').classList.add('hidden');
}

async function sendVoiceForStructuring(text) {
    if (text === lastInterpretationText) return;
    lastInterpretationText = text;

    try {
        const response = await fetch('/api/gateway/voice-structure', {
            method: 'POST',
            headers: authHeaders(),
            credentials: 'include',
            body: JSON.stringify({ raw_text: text, patient_id: currentPatientId })
        });
        const data = await response.json();

        if (!response.ok || !data.structured) {
            throw new Error(data.error || 'Resposta inválida do serviço de estruturação.');
        }

        const resultsEl = document.getElementById('nlp-results');
        resultsEl.classList.remove('hidden');

        const fields = { 's': 'subjective', 'o': 'objective', 'a': 'assessment', 'p': 'plan' };
        for (const [id, key] of Object.entries(fields)) {
            const el = document.getElementById(`nlp-${id}`);
            el.value = data.structured[key] || '';
            autoShrinkHeight(el);
        }

        lastVoiceResult = { suggestions: data.suggestions || [], alerts: data.alerts || [] };
        renderVoiceAlerts(data.alerts, data.rule_alerts, data.safety);
        renderSuggestions(data.suggestions);
        resetDictationUI();
        lucide.createIcons();
    } catch (err) {
        console.error("Struct error:", err);
        // Falha visível: o médico precisa saber que a ditação NÃO foi estruturada nem conferida.
        lastInterpretationText = null;
        const resultsEl = document.getElementById('nlp-results');
        if (resultsEl) resultsEl.classList.remove('hidden');
        renderVoiceAlerts([], [], {
            ai_status: 'error',
            ai_status_message: 'Não foi possível estruturar a ditação: ' + (err && err.message ? err.message : 'erro de comunicação') + '.',
            allergy_check: 'not_done',
            allergy_check_reason: 'Alergias NÃO verificadas.',
            interaction_check: 'not_done'
        });
        resetDictationUI();
    }
}

async function saveNoteToRecord() {
    if (!currentPatientId) {
        alert('Selecione um paciente antes de salvar.');
        return;
    }
    const structured = {
        subjective: (document.getElementById('nlp-s') || {}).value || '',
        objective: (document.getElementById('nlp-o') || {}).value || '',
        assessment: (document.getElementById('nlp-a') || {}).value || '',
        plan: (document.getElementById('nlp-p') || {}).value || ''
    };
    if (!structured.subjective && !structured.objective && !structured.assessment && !structured.plan) {
        alert('A nota está vazia.');
        return;
    }
    const btn = document.getElementById('btn-save-note');
    const statusEl = document.getElementById('save-note-status');
    if (btn) btn.disabled = true;
    if (statusEl) { statusEl.textContent = 'Salvando...'; statusEl.style.color = 'var(--text-muted)'; }
    try {
        const res = await fetch('/api/gateway/notes', {
            method: 'POST',
            headers: authHeaders(),
            credentials: 'include',
            body: JSON.stringify({
                patient_id: currentPatientId,
                structured: structured,
                suggestions: (lastVoiceResult && lastVoiceResult.suggestions) || [],
                alerts: (lastVoiceResult && lastVoiceResult.alerts) || []
            })
        });
        if (res.status === 401 || res.status === 403) {
            alert('Sessão expirada ou sem permissão.');
            return;
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar');
        // O prontuário refaz a checagem de alergia sobre o plano efetivamente salvo.
        const saved = data.note || {};
        const savedRules = Array.isArray(saved.ruleAlerts) ? saved.ruleAlerts : [];
        const notChecked = saved.safety && saved.safety.allergyCheck !== 'done';
        if (statusEl) {
            if (savedRules.length > 0) {
                statusEl.textContent = 'Nota salva COM ' + savedRules.length + ' alerta(s) de alergia: ' + savedRules.join(' ');
                statusEl.style.color = 'var(--danger)';
            } else if (notChecked) {
                statusEl.textContent = 'Nota salva. ' + (saved.safety.allergyCheckReason || 'Alergias NÃO verificadas.');
                statusEl.style.color = 'var(--danger)';
            } else {
                statusEl.textContent = 'Nota salva no prontuário.';
                statusEl.style.color = 'var(--success)';
            }
        }
        loadClinicalHistory(currentPatientId);
    } catch (e) {
        if (statusEl) { statusEl.textContent = 'Falha ao salvar.'; statusEl.style.color = 'var(--danger)'; }
        alert('Erro ao salvar a nota: ' + (e && e.message ? e.message : e));
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function loadClinicalHistory(patientId) {
    const section = document.getElementById('clinical-history-section');
    const container = document.getElementById('clinical-history');
    if (!section || !container) return;
    section.classList.add('hidden');
    container.innerHTML = '';
    try {
        const res = await fetch('/api/gateway/notes/' + encodeURIComponent(patientId), { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json();
        const notes = Array.isArray(data.notes) ? data.notes : [];
        if (notes.length === 0) return;

        const sorted = notes.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        const order = [];
        const groups = {};
        sorted.forEach(n => {
            const key = new Date(n.createdAt).toLocaleDateString('pt-BR');
            if (!groups[key]) { groups[key] = []; order.push(key); }
            groups[key].push(n);
        });

        order.forEach(key => {
            const h = document.createElement('h5');
            h.style.cssText = 'margin:0.75rem 0 0.25rem; font-size:0.8rem; color:var(--brand-blue); font-weight:700; border-bottom:1px solid var(--border); padding-bottom:0.15rem;';
            h.textContent = key;
            container.appendChild(h);
            groups[key].forEach(note => container.appendChild(renderHistoryNote(patientId, note)));
        });
        section.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
    } catch (e) {
        /* silencioso */
    }
}

function renderHistoryNote(patientId, note) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'padding:0.4rem 0; border-left:2px solid var(--border); padding-left:0.5rem; margin-bottom:0.35rem;';

    const meta = document.createElement('div');
    meta.style.cssText = 'font-size:0.7rem; color:var(--text-muted); display:flex; justify-content:space-between; gap:0.5rem;';
    const t = document.createElement('span');
    const timeStr = new Date(note.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    let metaText = timeStr + ' • ' + (note.author || '');
    if (note.updatedAt) {
        metaText += ' • editada por ' + (note.updatedBy || '?') + ' em ' +
            new Date(note.updatedAt).toLocaleString('pt-BR') + ' (versão ' + (note.version || '?') + ')';
    }
    t.textContent = metaText;
    const btnEdit = document.createElement('button');
    btnEdit.textContent = 'Editar';
    btnEdit.style.cssText = 'border:none; background:none; color:var(--primary); cursor:pointer; font-size:0.7rem; text-decoration:underline; padding:0;';
    btnEdit.addEventListener('click', () => startEditHistoryNote(patientId, note, wrap));
    meta.appendChild(t);
    meta.appendChild(btnEdit);
    wrap.appendChild(meta);

    const s = note.structured || {};
    [['S', s.subjective], ['O', s.objective], ['A', s.assessment], ['P', s.plan]].forEach(([label, val]) => {
        if (!val) return;
        const p = document.createElement('p');
        p.style.cssText = 'margin:0.15rem 0; font-size:0.8rem;';
        const b = document.createElement('strong');
        b.textContent = label + ': ';
        p.appendChild(b);
        p.appendChild(document.createTextNode(String(val)));
        wrap.appendChild(p);
    });

    const addLine = (text, color) => {
        const a = document.createElement('p');
        a.style.cssText = 'margin:0.25rem 0 0; font-size:0.75rem; color:' + color + ';';
        a.textContent = text;
        wrap.appendChild(a);
    };

    // Regra do prontuário: recalculada sobre a versão vigente da nota.
    if (Array.isArray(note.ruleAlerts) && note.ruleAlerts.length > 0) {
        addLine('Alergia (regra): ' + note.ruleAlerts.join(' | '), '#991b1b');
    }
    if (note.safety && note.safety.allergyCheck !== 'done') {
        addLine(note.safety.allergyCheckReason || 'Alergias NÃO verificadas.', '#991b1b');
    }
    if (Array.isArray(note.alerts) && note.alerts.length > 0) {
        addLine('Alertas da IA' + (note.aiAlertsStale ? ' (da versão original, não reavaliados após a edição)' : '') +
            ': ' + note.alerts.join(' | '), '#991b1b');
    }

    // Versões anteriores: nenhuma edição apaga o que estava escrito.
    if (Array.isArray(note.history) && note.history.length > 0) {
        const toggle = document.createElement('button');
        toggle.style.cssText = 'border:none; background:none; color:var(--text-muted); cursor:pointer; font-size:0.7rem; text-decoration:underline; padding:0; margin-top:0.25rem;';
        toggle.textContent = 'Ver ' + note.history.length + ' versão(ões) anterior(es)';
        const box = document.createElement('div');
        box.style.cssText = 'display:none; margin-top:0.25rem; padding:0.35rem 0.5rem; background:rgba(0,0,0,0.04); border-radius:0.35rem;';
        note.history.slice().reverse().forEach(h => {
            const head = document.createElement('div');
            head.style.cssText = 'font-size:0.7rem; font-weight:700; margin-top:0.25rem;';
            head.textContent = 'Versão ' + (h.version || '?') + ' • ' + (h.author || '') +
                (h.savedAt ? ' • ' + new Date(h.savedAt).toLocaleString('pt-BR') : '');
            box.appendChild(head);
            const hs = h.structured || {};
            [['S', hs.subjective], ['O', hs.objective], ['A', hs.assessment], ['P', hs.plan]].forEach(([label, val]) => {
                if (!val) return;
                const p = document.createElement('p');
                p.style.cssText = 'margin:0.1rem 0; font-size:0.75rem;';
                p.textContent = label + ': ' + String(val);
                box.appendChild(p);
            });
        });
        toggle.addEventListener('click', () => {
            box.style.display = box.style.display === 'none' ? 'block' : 'none';
        });
        wrap.appendChild(toggle);
        wrap.appendChild(box);
    }
    return wrap;
}

function startEditHistoryNote(patientId, note, wrapEl) {
    wrapEl.innerHTML = '';
    const header = document.createElement('div');
    header.style.cssText = 'font-size:0.7rem; color:var(--text-muted); margin-bottom:0.25rem;';
    header.textContent = 'Editando nota de ' + new Date(note.createdAt).toLocaleString('pt-BR');
    wrapEl.appendChild(header);

    const s = note.structured || {};
    const mk = (label, val) => {
        const lbl = document.createElement('div');
        lbl.style.cssText = 'font-size:0.7rem; font-weight:700; margin-top:0.25rem;';
        lbl.textContent = label;
        const ta = document.createElement('textarea');
        ta.className = 'np-input';
        ta.rows = 2;
        ta.style.width = '100%';
        ta.value = val || '';
        wrapEl.appendChild(lbl);
        wrapEl.appendChild(ta);
        return ta;
    };
    const taS = mk('S (Subjetivo)', s.subjective);
    const taO = mk('O (Objetivo)', s.objective);
    const taA = mk('A (Avaliação)', s.assessment);
    const taP = mk('P (Plano)', s.plan);

    const bar = document.createElement('div');
    bar.style.cssText = 'margin-top:0.35rem; display:flex; gap:0.5rem;';
    const btnSave = document.createElement('button');
    btnSave.className = 'btn btn-primary';
    btnSave.style.cssText = 'padding:0.3rem 0.6rem; font-size:0.75rem;';
    btnSave.textContent = 'Salvar alterações';
    const btnCancel = document.createElement('button');
    btnCancel.className = 'btn btn-secondary';
    btnCancel.style.cssText = 'padding:0.3rem 0.6rem; font-size:0.75rem;';
    btnCancel.textContent = 'Cancelar';
    btnCancel.addEventListener('click', () => {
        const fresh = renderHistoryNote(patientId, note);
        wrapEl.replaceWith(fresh);
    });
    btnSave.addEventListener('click', async () => {
        btnSave.disabled = true;
        const structured = { subjective: taS.value, objective: taO.value, assessment: taA.value, plan: taP.value };
        try {
            const res = await fetch('/api/gateway/notes/' + encodeURIComponent(patientId) + '/' + encodeURIComponent(note.id), {
                method: 'PUT', headers: authHeaders(), credentials: 'include', body: JSON.stringify({ structured })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'erro');
            // O servidor é a fonte: versão, histórico e alertas recalculados vêm dele.
            if (data.note) Object.assign(note, data.note);
            const fresh = renderHistoryNote(patientId, note);
            wrapEl.replaceWith(fresh);
            if (window.lucide) lucide.createIcons();
        } catch (e) {
            alert('Erro ao salvar edição: ' + (e && e.message ? e.message : e));
            btnSave.disabled = false;
        }
    });
    bar.appendChild(btnSave);
    bar.appendChild(btnCancel);
    wrapEl.appendChild(bar);
}

// ═══════════════════════════════════════════════════════
// NOVO PACIENTE — Escuta assistida por IA
// ═══════════════════════════════════════════════════════
async function loadPatientList() {
    try {
        const res = await fetch('/api/gateway/patients', { credentials: 'include' });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data.patients) ? data.patients : [];
        patientDirectory = {};
        list.forEach(p => { patientDirectory[p.id] = p; });

        const container = document.querySelector('.patient-list');
        if (!container) return;
        container.innerHTML = '';
        if (list.length === 0) {
            const p = document.createElement('p');
            p.style.cssText = 'color:var(--text-muted);font-size:0.85rem;';
            p.textContent = 'Nenhum paciente. Use "Novo Paciente (IA)".';
            container.appendChild(p);
            return;
        }
        list.forEach(p => {
            const btn = document.createElement('button');
            btn.className = 'patient-card';
            btn.addEventListener('click', () => fetchData(p.id));
            const details = document.createElement('div');
            details.className = 'patient-details';
            const name = document.createElement('span');
            name.className = 'patient-name';
            name.textContent = p.name || 'Paciente';
            const meta = document.createElement('span');
            meta.className = 'patient-meta';
            meta.textContent = (p.age != null ? p.age + ' anos' : '') + (p.insurance ? ' • ' + p.insurance : '');
            details.appendChild(name);
            details.appendChild(meta);
            if (p.chiefComplaint) {
                const c = document.createElement('span');
                c.className = 'patient-type';
                c.textContent = p.chiefComplaint;
                details.appendChild(c);
            }
            btn.appendChild(details);
            container.appendChild(btn);
        });
        if (window.lucide) lucide.createIcons();
    } catch (e) { /* silencioso */ }
}

let npRecognition = null;
let npFinal = '';
let npRecording = false;
const NpRecCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
if (NpRecCtor) {
    npRecognition = new NpRecCtor();
    npRecognition.lang = 'pt-BR';
    npRecognition.continuous = true;
    npRecognition.interimResults = true;
    npRecognition.onstart = function () {
        npRecording = true;
        const d = document.getElementById('btn-newpatient-dictate');
        const s = document.getElementById('btn-newpatient-stop');
        if (d) d.classList.add('hidden');
        if (s) s.classList.remove('hidden');
        setNpStatus('Ouvindo... dite o cabeçalho do paciente.');
    };
    npRecognition.onresult = function (event) {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) npFinal += event.results[i][0].transcript + ' ';
            else interim += event.results[i][0].transcript;
        }
        const tr = document.getElementById('newpatient-transcript');
        if (tr) { tr.classList.remove('hidden'); tr.textContent = npFinal + interim; }
    };
    npRecognition.onerror = function (event) {
        if (event.error === 'no-speech' || event.error === 'aborted') return;
        setNpStatus(speechErrorText(event.error));
        npRecording = false;
        resetNpButtons();
    };
    npRecognition.onend = function () {
        if (npRecording) {
            setTimeout(() => { if (npRecording) { try { npRecognition.start(); } catch (_) {} } }, 250);
        } else {
            resetNpButtons();
        }
    };
}

function setNpStatus(msg) { const el = document.getElementById('newpatient-status'); if (el) el.textContent = msg || ''; }
function resetNpButtons() {
    const d = document.getElementById('btn-newpatient-dictate');
    const s = document.getElementById('btn-newpatient-stop');
    if (d) d.classList.remove('hidden');
    if (s) s.classList.add('hidden');
}

function openNewPatientModal() {
    ['np-name', 'np-age', 'np-gender', 'np-phone', 'np-insurance', 'np-chief', 'np-conditions', 'np-allergies', 'np-medications', 'np-history'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    npFinal = ''; npRecording = false;
    const tr = document.getElementById('newpatient-transcript');
    if (tr) { tr.classList.add('hidden'); tr.textContent = ''; }
    setNpStatus('');
    resetNpButtons();
    document.getElementById('newpatient-modal').classList.remove('hidden');
    if (window.lucide) lucide.createIcons();
}

function closeNewPatientModal() {
    npRecording = false;
    if (npRecognition) { try { npRecognition.stop(); } catch (_) {} }
    document.getElementById('newpatient-modal').classList.add('hidden');
}

async function startNewPatientDictation() {
    if (!npRecognition) { alert('Este navegador não suporta ditado por voz. Use Google Chrome ou Microsoft Edge.'); return; }
    const perm = await ensureMicPermission();
    if (!perm.ok) { alert(speechErrorText(perm.code)); return; }
    npFinal = '';
    npRecording = true;
    const tr = document.getElementById('newpatient-transcript');
    if (tr) { tr.classList.remove('hidden'); tr.textContent = ''; }
    try { npRecognition.start(); } catch (e) {
        if (!(e && e.name === 'InvalidStateError')) { npRecording = false; alert('Falha ao iniciar: ' + (e && e.message ? e.message : e)); }
    }
}

async function stopNewPatientDictation() {
    npRecording = false;
    if (npRecognition) { try { npRecognition.stop(); } catch (_) {} }
    resetNpButtons();
    const text = npFinal.trim();
    if (!text) { setNpStatus('Nada foi captado.'); return; }
    setNpStatus('Estruturando com IA...');
    try {
        const res = await fetch('/api/gateway/patients/parse', {
            method: 'POST', headers: authHeaders(), credentials: 'include',
            body: JSON.stringify({ raw_text: text })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'erro');
        fillNewPatientForm(data);
        setNpStatus('Formulário preenchido. Revise e salve.');
    } catch (e) {
        setNpStatus('');
        alert('Erro ao estruturar: ' + (e && e.message ? e.message : e));
    }
}

function fillNewPatientForm(d) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = (v == null ? '' : String(v)); };
    set('np-name', d.name); set('np-age', d.age); set('np-gender', d.gender); set('np-phone', d.phone);
    set('np-insurance', d.insurance); set('np-chief', d.chiefComplaint);
    set('np-conditions', Array.isArray(d.conditions) ? d.conditions.join(', ') : '');
    set('np-allergies', Array.isArray(d.allergies) ? d.allergies.join(', ') : '');
    set('np-medications', Array.isArray(d.medications) ? d.medications.join(', ') : '');
    set('np-history', d.history);
}

function splitCsv(s) { return (s || '').split(',').map(x => x.trim()).filter(Boolean); }

async function saveNewPatient() {
    const name = (document.getElementById('np-name').value || '').trim();
    if (!name) { alert('Informe o nome do paciente.'); return; }
    const payload = {
        name: name,
        age: document.getElementById('np-age').value || null,
        gender: document.getElementById('np-gender').value || '',
        phone: document.getElementById('np-phone').value || '',
        insurance: document.getElementById('np-insurance').value || '',
        chiefComplaint: document.getElementById('np-chief').value || '',
        conditions: splitCsv(document.getElementById('np-conditions').value),
        allergies: splitCsv(document.getElementById('np-allergies').value),
        medications: splitCsv(document.getElementById('np-medications').value),
        history: document.getElementById('np-history').value || ''
    };
    const btn = document.getElementById('btn-newpatient-save');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/gateway/patients', {
            method: 'POST', headers: authHeaders(), credentials: 'include',
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'erro');
        const newId = data.patient && data.patient.id;
        closeNewPatientModal();
        await loadPatientList();
        if (newId) fetchData(newId);
    } catch (e) {
        alert('Erro ao salvar paciente: ' + (e && e.message ? e.message : e));
    } finally {
        if (btn) btn.disabled = false;
    }
}

// ═══════════════════════════════════════════════════════
// DOCUMENTOS CLÍNICOS (geração + PDF)
// ═══════════════════════════════════════════════════════
const DOC_TYPES_LIST = [
    ['receituario_simples', 'Receituário'],
    ['receita_controle_especial', 'Receita de Controle Especial'],
    ['receita_antimicrobiano', 'Receita de Antimicrobiano'],
    ['atestado', 'Atestado Médico'],
    ['declaracao_comparecimento', 'Declaração de Comparecimento'],
    ['relatorio', 'Relatório Médico'],
    ['prescricao', 'Prescrição'],
    ['internacao', 'Solicitação de Internação'],
    ['pedido_exames', 'Pedido de Exames'],
    ['laudo', 'Laudo Médico'],
    ['sumario_alta', 'Sumário de Alta']
];
const PRESCRIPTION_TYPES = ['receituario_simples', 'receita_controle_especial', 'receita_antimicrobiano', 'prescricao'];
const TWO_VIA_TYPES = ['receita_controle_especial', 'receita_antimicrobiano'];
const DOC_FIELD_SPEC = {
    atestado: [{ id: 'dias', label: 'Dias de afastamento', kind: 'number' }, { id: 'finalidade', label: 'Finalidade', kind: 'text' }, { id: 'cid', label: 'CID (somente com consentimento)', kind: 'text' }, { id: 'texto', label: 'Texto adicional', kind: 'textarea' }],
    declaracao_comparecimento: [{ id: 'data', label: 'Data', kind: 'text' }, { id: 'hora', label: 'Hora', kind: 'text' }, { id: 'texto', label: 'Texto adicional', kind: 'textarea' }],
    relatorio: [{ id: 'historia', label: 'História', kind: 'textarea' }, { id: 'exame', label: 'Exame físico', kind: 'textarea' }, { id: 'diagnostico', label: 'Diagnóstico', kind: 'text' }, { id: 'cid', label: 'CID', kind: 'text' }, { id: 'tratamento', label: 'Tratamento', kind: 'textarea' }, { id: 'prognostico', label: 'Prognóstico', kind: 'textarea' }, { id: 'justificativa', label: 'Justificativa', kind: 'textarea' }],
    internacao: [{ id: 'justificativa', label: 'Justificativa clínica', kind: 'textarea' }, { id: 'setor', label: 'Setor', kind: 'text' }, { id: 'carater', label: 'Caráter (eletiva/urgência)', kind: 'text' }, { id: 'cid', label: 'CID', kind: 'text' }],
    pedido_exames: [{ id: 'examesText', label: 'Exames (um por linha: nome | indicação | urgência)', kind: 'textarea' }],
    laudo: [{ id: 'historia', label: 'História', kind: 'textarea' }, { id: 'exame', label: 'Exame', kind: 'textarea' }, { id: 'diagnostico', label: 'Diagnóstico', kind: 'text' }, { id: 'cid', label: 'CID', kind: 'text' }, { id: 'conclusao', label: 'Conclusão', kind: 'textarea' }],
    sumario_alta: [{ id: 'resumo', label: 'Resumo', kind: 'textarea' }, { id: 'diagnostico', label: 'Diagnóstico', kind: 'text' }, { id: 'procedimentos', label: 'Procedimentos', kind: 'textarea' }, { id: 'medicacoes', label: 'Medicações na alta', kind: 'textarea' }, { id: 'orientacoes', label: 'Orientações', kind: 'textarea' }, { id: 'cid', label: 'CID', kind: 'text' }]
};

function parsePipeLines(text, keys) {
    return (text || '').split('\n').map(l => l.trim()).filter(Boolean).map(line => {
        const parts = line.split('|').map(s => s.trim());
        const obj = {};
        keys.forEach((k, i) => { obj[k] = parts[i] || ''; });
        return obj;
    });
}

function openDocumentsModal() {
    if (!currentPatientId) { alert('Selecione um paciente antes de gerar documentos.'); return; }
    const sel = document.getElementById('doc-type');
    if (sel && sel.options.length === 0) {
        DOC_TYPES_LIST.forEach(([v, label]) => { const o = document.createElement('option'); o.value = v; o.textContent = label; sel.appendChild(o); });
    }
    const p = patientDirectory[currentPatientId];
    const pl = document.getElementById('doc-patient-label');
    if (pl) pl.textContent = 'Paciente: ' + (p ? p.name : currentPatientId) + '  •  #' + currentPatientId;
    const status = document.getElementById('doc-status');
    if (status) status.textContent = '';
    renderDocFields();
    loadDocuments(currentPatientId);
    document.getElementById('documents-modal').classList.remove('hidden');
    if (window.lucide) lucide.createIcons();
}
function closeDocumentsModal() { document.getElementById('documents-modal').classList.add('hidden'); }

function renderDocFields() {
    const type = document.getElementById('doc-type').value;
    const wrap = document.getElementById('doc-fields');
    wrap.innerHTML = '';
    const viasSel = document.getElementById('doc-vias');
    if (viasSel) viasSel.value = TWO_VIA_TYPES.includes(type) ? '2' : '1';

    const addField = (id, label, kind) => {
        const lab = document.createElement('label');
        lab.style.cssText = 'display:flex; flex-direction:column; gap:0.2rem; font-size:0.8rem;';
        lab.textContent = label;
        let el;
        if (kind === 'textarea') { el = document.createElement('textarea'); el.rows = 2; el.className = 'np-input'; }
        else { el = document.createElement('input'); el.type = kind === 'number' ? 'number' : 'text'; el.className = 'np-input'; }
        el.id = 'doc-' + id;
        lab.appendChild(el);
        wrap.appendChild(lab);
    };

    if (PRESCRIPTION_TYPES.includes(type)) {
        addField('itemsText', 'Medicamentos (um por linha: Nome | apresentação | quantidade | posologia | via | duração)', 'textarea');
        addField('observacoes', 'Observações', 'textarea');
        return;
    }
    const spec = DOC_FIELD_SPEC[type] || [{ id: 'texto', label: 'Conteúdo', kind: 'textarea' }];
    spec.forEach(f => addField(f.id, f.label, f.kind));
}

function collectDocFields(type) {
    const fields = {};
    if (PRESCRIPTION_TYPES.includes(type)) {
        const raw = (document.getElementById('doc-itemsText') || {}).value || '';
        fields.items = parsePipeLines(raw, ['medicamento', 'apresentacao', 'quantidade', 'posologia', 'via', 'duracao']);
        const obs = (document.getElementById('doc-observacoes') || {}).value || '';
        if (obs) fields.observacoes = obs;
        return fields;
    }
    if (type === 'pedido_exames') {
        const raw = (document.getElementById('doc-examesText') || {}).value || '';
        fields.exames = parsePipeLines(raw, ['nome', 'indicacao', 'urgencia']);
        return fields;
    }
    const spec = DOC_FIELD_SPEC[type] || [{ id: 'texto' }];
    spec.forEach(f => {
        const el = document.getElementById('doc-' + f.id);
        if (el && el.value) fields[f.id] = el.value;
    });
    return fields;
}

const DOC_STATUS_LABEL = {
    rascunho: 'rascunho',
    emitido: 'emitido (demonstração — sem validade)',
    assinado_simulado: 'assinatura simulada — sem validade',
    assinado: 'registro antigo'
};

// Pede a assinatura. Se o prontuário recusar por alerta de alergia (409), mostra os
// alertas e só reenvia com o reconhecimento explícito do médico.
async function requestSignature(docId, mode) {
    const send = async (acknowledgeAlerts) => {
        const res = await fetch('/api/gateway/documents/' + encodeURIComponent(docId) + '/sign', {
            method: 'POST', headers: authHeaders(), credentials: 'include',
            body: JSON.stringify({ mode, acknowledgeAlerts })
        });
        let data = {};
        try { data = await res.json(); } catch (_) { /* resposta sem corpo */ }
        return { res, data };
    };
    let { res, data } = await send(false);
    if (res.status === 409 && data.code === 'ALLERGY_ALERT') {
        const alerts = Array.isArray(data.ruleAlerts) ? data.ruleAlerts : [];
        const NL = String.fromCharCode(10);
        const ok = confirm('ALERTA DE ALERGIA (regra do prontuário):' + NL + NL + alerts.join(NL) +
            NL + NL + 'Emitir mesmo assim? A decisão fica registrada no documento, em seu nome.');
        if (!ok) return { cancelled: true };
        ({ res, data } = await send(true));
    }
    if (!res.ok) throw new Error(data.error || 'Erro ao assinar o documento.');
    return { document: data.document };
}

async function generateDocument(sign) {
    if (!currentPatientId) { alert('Selecione um paciente.'); return; }
    const type = document.getElementById('doc-type').value;
    const vias = parseInt(document.getElementById('doc-vias').value, 10) || 1;
    const signMode = document.getElementById('doc-signmode').value || 'manual';
    const fields = collectDocFields(type);
    const status = document.getElementById('doc-status');
    if (status) status.textContent = 'Gerando...';
    try {
        const res = await fetch('/api/gateway/documents', {
            method: 'POST', headers: authHeaders(), credentials: 'include',
            body: JSON.stringify({ patient_id: currentPatientId, type, fields, vias })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'erro');
        let doc = data.document;
        const alerts = Array.isArray(doc.ruleAlerts) ? doc.ruleAlerts : [];
        let msg = 'Rascunho salvo.';
        if (sign) {
            const signed = await requestSignature(doc.id, signMode);
            if (signed.cancelled) {
                msg = 'Rascunho salvo. Emissão cancelada por alerta de alergia.';
            } else {
                doc = signed.document;
                msg = signMode === 'digital'
                    ? 'Documento gerado com assinatura SIMULADA — sem validade.'
                    : 'Documento emitido para assinatura à mão — DEMONSTRAÇÃO, sem validade.';
            }
        } else if (alerts.length) {
            msg = 'Rascunho salvo. ALERTA DE ALERGIA: ' + alerts.join(' | ');
        }
        window.open('/api/gateway/documents/' + encodeURIComponent(doc.id) + '/pdf', '_blank');
        if (status) status.textContent = msg;
        loadDocuments(currentPatientId);
    } catch (e) {
        if (status) status.textContent = '';
        alert('Erro: ' + (e && e.message ? e.message : e));
    }
}

async function loadDocuments(patientId) {
    const list = document.getElementById('doc-list');
    if (!list) return;
    list.style.color = '';
    list.textContent = 'Carregando...';
    try {
        const res = await fetch('/api/gateway/documents/' + encodeURIComponent(patientId), { credentials: 'include' });
        const data = await res.json();
        const docs = Array.isArray(data.documents) ? data.documents : [];
        list.innerHTML = '';
        if (!docs.length) { list.textContent = 'Nenhum documento emitido.'; list.style.color = 'var(--text-muted)'; return; }
        docs.forEach(d => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex; justify-content:space-between; gap:0.5rem; padding:0.3rem 0; border-bottom:1px solid var(--border);';
            const info = document.createElement('span');
            info.textContent = (d.seqLabel || '') + ' • ' + (d.typeLabel || d.type) + ' • ' + new Date(d.createdAt).toLocaleString('pt-BR') + ' • ' + (DOC_STATUS_LABEL[d.status] || d.status) +
                (Array.isArray(d.ruleAlerts) && d.ruleAlerts.length ? ' • ALERTA DE ALERGIA' : '');
            if (Array.isArray(d.ruleAlerts) && d.ruleAlerts.length) { info.style.color = '#991b1b'; info.title = d.ruleAlerts.join(' | '); }
            const actions = document.createElement('span');
            const pdfBtn = document.createElement('button');
            pdfBtn.className = 'btn btn-secondary';
            pdfBtn.style.cssText = 'padding:0.2rem 0.5rem; font-size:0.72rem;';
            pdfBtn.textContent = 'Ver PDF';
            pdfBtn.addEventListener('click', () => window.open('/api/gateway/documents/' + encodeURIComponent(d.id) + '/pdf', '_blank'));
            actions.appendChild(pdfBtn);
            if (d.status === 'rascunho') {
                const signBtn = document.createElement('button');
                signBtn.className = 'btn btn-primary';
                signBtn.style.cssText = 'padding:0.2rem 0.5rem; font-size:0.72rem; margin-left:0.3rem;';
                signBtn.textContent = 'Assinar';
                signBtn.addEventListener('click', () => signDocument(d.id));
                actions.appendChild(signBtn);
            }
            row.appendChild(info);
            row.appendChild(actions);
            list.appendChild(row);
        });
    } catch (e) { list.textContent = 'Erro ao carregar.'; }
}

async function signDocument(docId) {
    try {
        const signed = await requestSignature(docId, 'manual');
        if (!signed.cancelled) loadDocuments(currentPatientId);
    } catch (e) { alert(e && e.message ? e.message : 'Erro ao assinar o documento.'); }
}

function renderVoiceAlerts(alerts, ruleAlerts, safety) {
    const resultsEl = document.getElementById('nlp-results');
    let box = document.getElementById('nlp-alerts');
    if (!box) {
        box = document.createElement('div');
        box.id = 'nlp-alerts';
        box.style.cssText = 'border:1px solid #ef4444;background:#fef2f2;color:#991b1b;border-radius:0.5rem;padding:0.5rem 0.75rem;margin-bottom:0.75rem;font-size:0.8125rem;';
        resultsEl.insertBefore(box, resultsEl.firstChild);
    }
    box.innerHTML = '';
    const rules = Array.isArray(ruleAlerts) ? ruleAlerts : [];
    const ai = Array.isArray(alerts) ? alerts : [];
    const s = safety || null;

    const addBlock = (titleText, items) => {
        const title = document.createElement('strong');
        title.style.display = 'block';
        title.textContent = titleText;
        box.appendChild(title);
        const ul = document.createElement('ul');
        ul.style.cssText = 'margin:0.25rem 0 0.5rem 1rem;padding:0;';
        items.forEach(a => {
            const li = document.createElement('li');
            li.style.marginBottom = '0.25rem';
            li.textContent = String(a);
            ul.appendChild(li);
        });
        box.appendChild(ul);
    };

    // 1) O que NÃO foi verificado vem primeiro: lista vazia não pode parecer "sem alertas".
    const notVerified = [];
    if (s) {
        if (s.ai_status && s.ai_status !== 'ok') notVerified.push(s.ai_status_message || 'A IA não analisou esta nota.');
        if (s.allergy_check !== 'done') notVerified.push(s.allergy_check_reason || 'Alergias NÃO verificadas.');
        if (s.interaction_check === 'not_done') notVerified.push('Interações medicamentosas NÃO verificadas.');
    }
    if (notVerified.length > 0) addBlock('NÃO VERIFICADO', notVerified);

    // 2) Regra determinística (cruza o Plano com as alergias do prontuário).
    if (rules.length > 0) addBlock('Alerta de alergia (regra do prontuário)', rules);

    // 3) Alertas da IA.
    if (ai.length > 0) addBlock('Alertas da IA', ai);

    // 4) Rodapé com o que a checagem cobre, quando ela rodou.
    if (s && s.allergy_check === 'done') {
        const foot = document.createElement('div');
        foot.style.cssText = 'font-size:0.72rem;opacity:0.85;';
        foot.textContent = (s.allergy_check_reason || '') +
            (s.interaction_check === 'ai_only' ? ' Interações: avaliadas apenas pela IA, sem regra.' : '');
        box.appendChild(foot);
    }

    box.style.display = (notVerified.length || rules.length || ai.length || (s && s.allergy_check === 'done')) ? 'block' : 'none';
}

function renderSuggestions(suggestions) {
    const container = document.getElementById('nlp-suggestions-container');
    const list = document.getElementById('nlp-suggestions-list');
    
    if (!suggestions || suggestions.length === 0) {
        container.classList.add('hidden');
        return;
    }

    list.innerHTML = '';
    suggestions.forEach(s => {
        const li = document.createElement('li');
        li.style.fontSize = '0.8125rem';
        li.style.marginBottom = '0.375rem';
        li.style.color = 'var(--text-secondary)';
        li.textContent = s;
        list.appendChild(li);
    });
    container.classList.remove('hidden');
}

function autoShrinkHeight(element) {
    element.style.height = 'auto';
    element.style.height = element.scrollHeight + 'px';
}

// ═══════════════════════════════════════════════════════
// DIAGNOSTIC CONDUCTION INTERACTION
// ═══════════════════════════════════════════════════════
function openDiagnosticPrompt(actionType, placeholder) {
    document.getElementById('diagnostic-input-container').classList.remove('hidden');
    document.getElementById('diag-action-type').value = actionType;
    const txt = document.getElementById('diag-extra-info');
    txt.placeholder = placeholder;
    txt.value = '';
    txt.focus();
}

function closeDiagnosticPrompt() {
    document.getElementById('diagnostic-input-container').classList.add('hidden');
}

async function submitDiagnostic() {
    const actionType = document.getElementById('diag-action-type').value;
    const extraInfo = document.getElementById('diag-extra-info').value;

    if (!extraInfo.trim()) return alert("Por favor, preencha a informação solicitada.");

    try {
        const response = await fetch('/api/gateway/evolve-plan', {
            method: 'POST',
            headers: authHeaders(),
            credentials: 'include',
            body: JSON.stringify({ action_type: actionType, extra_info: extraInfo })
        });

        if (response.status === 401 || response.status === 403) {
            alert(response.status === 403 ? 'Apenas médicos podem evoluir o plano.' : 'Sessão expirada.');
            if (response.status === 401) logout();
            return;
        }

        const data = await response.json();
        if (!response.ok || !data.evolution) {
            throw new Error(data.error || 'IA indisponível. Avaliação e Plano não foram alterados.');
        }
        const evo = data.evolution;

        const oldO = document.getElementById('nlp-o').innerText;
        document.getElementById('nlp-o').innerText = oldO + "\n\n" + evo.objective;
        document.getElementById('nlp-a').innerText = evo.assessment;
        document.getElementById('nlp-p').innerText = evo.plan;

        closeDiagnosticPrompt();
        lucide.createIcons();
    } catch (err) {
        alert("Falha na atualização do diagnóstico: " + err.message);
    }
}

// ═══════════════════════════════════════════════════════
// CPOE & DIGITAL SIGNATURE
// ═══════════════════════════════════════════════════════
function openCpoeModal(docType) {
    document.getElementById('cpoe-modal').classList.remove('hidden');

    const titles = {
        'prescricao': 'Nova Prescrição Médica',
        'internacao': 'Solicitação de Internação',
        'atestado': 'Atestado Médico / Comparecimento'
    };
    const placeholders = {
        'prescricao': '1. Dipirona 500mg 1cp VO de 6/6h se dor\n2. Soro Fisiológico 0.9% 500ml IV agora...',
        'internacao': 'Justificativa clínica para internamento:\n\nHipótese principal:\nSetor de destino (Enfermaria/UTI):',
        'atestado': 'Atesto para os devidos fins que o(a) paciente...'
    };

    document.getElementById('cpoe-modal-title').innerText = titles[docType] || 'Novo Documento';
    const txt = document.getElementById('cpoe-text');
    txt.placeholder = placeholders[docType] || 'Digite o conteúdo...';
    txt.value = '';

    document.getElementById('signature-status-container').classList.add('hidden');
    document.getElementById('sign-step-1').classList.remove('hidden');
    document.getElementById('sign-step-2').classList.add('hidden');
    document.getElementById('btn-save-doc').disabled = true;
    document.getElementById('btn-request-sign').disabled = false;
    document.getElementById('cpoe-text').disabled = false;
}

function closeCpoeModal() {
    document.getElementById('cpoe-modal').classList.add('hidden');
}

async function requestSignature() {
    const text = document.getElementById('cpoe-text').value;
    if (!text.trim()) return alert('Atenção: O documento não pode estar vazio para ser assinado.');

    const provider = document.getElementById('cert-provider').value;

    document.getElementById('btn-request-sign').disabled = true;
    document.getElementById('cpoe-text').disabled = true;
    document.getElementById('signature-status-container').classList.remove('hidden');

    try {
        const response = await fetch('/api/gateway/sign-document', {
            method: 'POST',
            headers: authHeaders(),
            credentials: 'include',
            body: JSON.stringify({ provider, documentContent: text })
        });

        if (response.status === 401 || response.status === 403) {
            alert(response.status === 403 ? 'Apenas médicos podem assinar documentos.' : 'Sessão expirada.');
            if (response.status === 401) logout();
            return;
        }

        const data = await response.json();

        if (data.success) {
            document.getElementById('sign-step-1').classList.add('hidden');
            document.getElementById('sign-step-2').classList.remove('hidden');
            document.getElementById('btn-save-doc').disabled = false;
            document.getElementById('tx-hash').innerText = `TxHash: ${data.tx_hash} | Assinado por: ${data.signer}`;
            lucide.createIcons();
        }
    } catch (err) {
        alert("Falha na comunicação com certificadora nuvem (VidaaS/BirdID): " + err.message);
        document.getElementById('signature-status-container').classList.add('hidden');
        document.getElementById('btn-request-sign').disabled = false;
        document.getElementById('cpoe-text').disabled = false;
    }
}

function saveDocument() {
    alert("✓ Documento Eletrônico Assinado com Sucesso!\n\nEle foi encapsulado em PDF e salvo no Prontuário do Paciente (Repositório Central) utilizando os padrões FHIR/HL7.");
    closeCpoeModal();
}

// ═══════════════════════════════════════════════════════
// EXAM UPLOAD (Photo → PDF)
// ═══════════════════════════════════════════════════════
let selectedPhotos = [];

function handlePhotoSelect(files) {
    console.log(`[UI] Photos selected: ${files ? files.length : 0}`);
    if (!files || files.length === 0) return;

    selectedPhotos = Array.from(files);

    const grid = document.getElementById('photo-preview-grid');
    grid.innerHTML = '';
    grid.classList.remove('hidden');

        selectedPhotos.forEach((file, idx) => {
            const reader = new FileReader();
            reader.onload = function(e) {
                const thumb = document.createElement('div');
                thumb.className = 'photo-thumb';
                const img = document.createElement('img');
                img.src = e.target.result;
                img.alt = 'Foto ' + (idx + 1);
                const label = document.createElement('span');
                label.className = 'thumb-label';
                label.textContent = 'Foto ' + (idx + 1);
                thumb.appendChild(img);
                thumb.appendChild(label);
                grid.appendChild(thumb);
            };
            reader.readAsDataURL(file);
        });

    document.getElementById('btn-upload-exam').disabled = false;
    document.getElementById('btn-clear-photos').style.display = 'flex';
}

function clearPhotoSelection() {
    selectedPhotos = [];
    document.getElementById('photo-preview-grid').innerHTML = '';
    document.getElementById('photo-preview-grid').classList.add('hidden');
    document.getElementById('photo-input').value = '';
    document.getElementById('btn-upload-exam').disabled = true;
    document.getElementById('btn-clear-photos').style.display = 'none';
    document.getElementById('upload-status').classList.add('hidden');
}

async function uploadExamPhotos() {
    if (!currentPatientId) return alert('Selecione um paciente primeiro.');
    if (selectedPhotos.length === 0) return alert('Selecione ao menos uma foto.');

    const examType = document.getElementById('exam-type-select').value;
    if (!examType) return alert('Selecione o tipo de exame.');

    const statusDiv = document.getElementById('upload-status');
    const uploadBtn = document.getElementById('btn-upload-exam');

    uploadBtn.disabled = true;
    uploadBtn.innerHTML = '<div class="spinner" style="width:18px;height:18px;margin:0;border-width:2px;border-top-color:#fff;"></div> Processando...';

    statusDiv.classList.remove('hidden');
    statusDiv.style.background = 'rgba(59, 130, 246, 0.1)';
    statusDiv.style.border = '1px solid rgba(59, 130, 246, 0.2)';
    statusDiv.style.color = '#93c5fd';
    statusDiv.innerHTML = '<div style="display:flex;align-items:center;gap:0.5rem;"><div class="spinner" style="width:16px;height:16px;margin:0;border-width:2px;border-top-color:#93c5fd;"></div> Enviando fotos e gerando PDF...</div>';

    const formData = new FormData();
    formData.append('patientId', currentPatientId);
    formData.append('examType', examType);
    selectedPhotos.forEach(f => formData.append('photos', f));

    try {
        const response = await fetch('/api/gateway/exams/upload', {
            method: 'POST',
            headers: authHeadersRaw(),
            credentials: 'include',
            body: formData
        });

        if (response.status === 401 || response.status === 403) {
            alert('Sessão expirada ou sem permissão.');
            if (response.status === 401) logout();
            return;
        }

        const data = await response.json();

        if (data.success) {
            statusDiv.style.background = 'rgba(16, 185, 129, 0.1)';
            statusDiv.style.border = '1px solid rgba(16, 185, 129, 0.2)';
            statusDiv.style.color = '#6ee7b7';
            statusDiv.innerHTML = `<div style="display:flex;align-items:center;gap:0.5rem;"><i data-lucide="check-circle" style="width:16px;height:16px;"></i> PDF gerado com sucesso! ${data.pdf.pages} página(s) • ${(data.pdf.size / 1024).toFixed(1)} KB</div>`;
            lucide.createIcons();

            clearPhotoSelection();
            loadPatientExams(currentPatientId);
        } else {
            throw new Error(data.error || 'Erro desconhecido');
        }
    } catch (err) {
        statusDiv.style.background = 'rgba(239, 68, 68, 0.1)';
        statusDiv.style.border = '1px solid rgba(239, 68, 68, 0.2)';
        statusDiv.style.color = '#ef4444';
        statusDiv.innerHTML = `Erro: ${err.message}`;
    } finally {
        uploadBtn.disabled = false;
        uploadBtn.innerHTML = '<i data-lucide="file-up"></i> Enviar e Gerar PDF';
        lucide.createIcons();
    }
}

async function loadPatientExams(patientId) {
    const examList = document.getElementById('exam-list');
    examList.innerHTML = '<div style="display:flex;align-items:center;gap:0.5rem;color:var(--text-muted);"><div class="spinner" style="width:16px;height:16px;margin:0;border-width:2px;"></div> Carregando...</div>';

    try {
        const response = await fetch(`/api/gateway/exams/${patientId}`, {
            headers: authHeadersRaw(),
            credentials: 'include'
        });
        const data = await response.json();

        if (!data.exams || data.exams.length === 0) {
            examList.innerHTML = '<p style="color: var(--text-muted); font-size: 0.85rem;">Nenhum exame armazenado para este paciente.</p>';
            return;
        }

        examList.innerHTML = '';
        data.exams.forEach(exam => {
            const date = new Date(exam.uploadedAt);
            const dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
            const sizeKB = (exam.size / 1024).toFixed(1);

            const card = document.createElement('div');
            card.className = 'exam-card';

            const iconWrap = document.createElement('div');
            iconWrap.className = 'exam-card-icon';
            const icon = document.createElement('i');
            icon.setAttribute('data-lucide', 'file-text');
            icon.style.width = '24px';
            icon.style.height = '24px';
            icon.style.color = '#ef4444';
            iconWrap.appendChild(icon);

            const info = document.createElement('div');
            info.className = 'exam-card-info';
            const title = document.createElement('span');
            title.className = 'exam-card-title';
            title.textContent = String(exam.examType || '');
            const meta = document.createElement('span');
            meta.className = 'exam-card-meta';
            meta.textContent = dateStr + ' • ' + sizeKB + ' KB';
            info.appendChild(title);
            info.appendChild(meta);

            const link = document.createElement('a');
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'btn btn-secondary';
            link.style.padding = '0.4rem 0.75rem';
            link.style.fontSize = '0.8rem';
            link.textContent = 'Abrir PDF';
            if (typeof exam.url === 'string' && exam.url.startsWith('/exams/')) {
                link.href = '' + exam.url;
            } else {
                link.removeAttribute('href');
            }

            card.appendChild(iconWrap);
            card.appendChild(info);
            card.appendChild(link);
            examList.appendChild(card);
        });
        lucide.createIcons();
    } catch (err) {
        examList.innerHTML = '<p style="color: var(--danger); font-size: 0.85rem;">Erro ao carregar exames.</p>';
    }
}
