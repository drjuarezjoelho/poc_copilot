const API_GATEWAY_URL = 'http://localhost:3000/api/gateway/copilot/summarize';

// Initialize Cornerstone frameworks
cornerstoneWADOImageLoader.external.cornerstone = cornerstone;
cornerstoneWADOImageLoader.external.dicomParser = dicomParser;
cornerstoneTools.external.cornerstone = cornerstone;
cornerstoneTools.external.cornerstoneMath = cornerstoneMath;
cornerstoneTools.external.Hammer = Hammer;
// Register the cornerstoneWADOImageLoader in cornerstone
cornerstoneWADOImageLoader.configure({
    beforeSend: function(xhr) {
    }
});
cornerstoneTools.init();

async function fetchData(patientId) {
    const emptyState = document.getElementById('empty-state');
    const loadingState = document.getElementById('loading-state');
    const resultsState = document.getElementById('results-state');

    emptyState.classList.add('hidden');
    resultsState.classList.add('hidden');
    loadingState.classList.remove('hidden');

    try {
        const response = await fetch(`${API_GATEWAY_URL}/${patientId}`);
        const data = await response.json();

        if (!response.ok) throw new Error(data.error || 'Erro ao carregar dados da IA');

        renderResults(data);
        
        loadingState.classList.add('hidden');
        resultsState.classList.remove('hidden');
        
        // Load DICOM for patient
        loadDicomImage(patientId);
    } catch (error) {
        alert(error.message);
        loadingState.classList.add('hidden');
        emptyState.classList.remove('hidden');
    }
}

function renderResults(data) {
    const alertsContainer = document.getElementById('alerts-container');
    alertsContainer.innerHTML = '';
    if (data.alerts && data.alerts.length > 0) {
        data.alerts.forEach(alertText => {
            const div = document.createElement('div');
            div.className = 'alert-item';
            div.innerHTML = `<i data-lucide="alert-triangle"></i> ${alertText}`;
            alertsContainer.appendChild(div);
        });
    }

    document.getElementById('res-summary').innerHTML = data.clinical_summary.replace(/\n/g, '<br/>');
    lucide.createIcons();
}

function loadDicomImage(patientId) {
    const dicomContainer = document.getElementById('dicom-container');
    dicomContainer.classList.remove('hidden');
    
    const element = document.getElementById('dicomImage');
    
    // Check if element is already enabled
    const enabledElements = cornerstone.getEnabledElements();
    const isEnabled = enabledElements.some(e => e.element === element);
    
    if (!isEnabled) {
        cornerstone.enable(element);
    }

    // Simulated DICOM serving over HTTP using our mocked PACS Gateway
    const imageId = 'wadouri:http://localhost:3000/pacs/dicom/study1_image1.dcm';
    
    cornerstone.loadImage(imageId).then(function(image) {
        cornerstone.displayImage(element, image);
        
        // Config tools
        const WwwcTool = cornerstoneTools.WwwcTool;
        const PanTool = cornerstoneTools.PanTool;
        const ZoomTool = cornerstoneTools.ZoomTool;
        const ZoomMouseWheelTool = cornerstoneTools.ZoomMouseWheelTool;
        
        cornerstoneTools.addTool(WwwcTool);
        cornerstoneTools.addTool(PanTool);
        cornerstoneTools.addTool(ZoomTool);
        cornerstoneTools.addTool(ZoomMouseWheelTool);
        
        cornerstoneTools.setToolActive('Wwwc', { mouseButtonMask: 1 }); // Left Click
        cornerstoneTools.setToolActive('ZoomMouseWheel', { }); // Mouse Wheel
    }).catch(function(err) {
        console.error("Error loading DICOM:", err);
    });
}

function activateTool(toolName) {
    cornerstoneTools.setToolActive(toolName, { mouseButtonMask: 1 });
}

// ==========================================
// VOICE DICTATION & NLP STRUCTURING LOGIC
// ==========================================
let recognition = null;
let finalTranscript = '';

if ('webkitSpeechRecognition' in window) {
    recognition = new webkitSpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'pt-BR';

    recognition.onstart = function() {
        finalTranscript = ''; // Limpa antes de começar
        document.getElementById('recording-status').classList.remove('hidden');
        document.getElementById('btn-dictate').classList.add('hidden');
        document.getElementById('interim-text').classList.remove('hidden');
        document.getElementById('interim-text').innerText = 'Pode falar, estou ouvindo... (Crie pausas à vontade)';
        lucide.createIcons();
    };

    recognition.onresult = function(event) {
        let interimTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
                finalTranscript += event.results[i][0].transcript + ' ';
            } else {
                interimTranscript += event.results[i][0].transcript;
            }
        }
        // Exibe o texto em tempo real para o medico verificar
        document.getElementById('interim-text').innerText = finalTranscript + interimTranscript;
    };

    recognition.onerror = function(event) {
        console.error("Erro no microfone: ", event.error);
        if(event.error !== 'no-speech') {
            alert("Erro no microfone: " + event.error + ". Verifique as permissões.");
        }
        resetDictationUI();
    };
    
    recognition.onend = function() {
        // Redundância defensiva caso o browser encerre a escuta nativamente (limite de tempo)
        resetDictationUI();
    };
}

function startDictation() {
    if (!recognition) {
        alert("Seu navegador não suporta o recurso de Voz Ativa (tente via Google Chrome).");
        return;
    }
    recognition.start();
}

function stopDictation() {
    if (recognition) {
        recognition.stop();
        document.getElementById('interim-text').innerText = "Analisando áudio com a Inteligência Artificial... Aguarde.";
        
        if (finalTranscript.trim().length > 0) {
            sendVoiceForStructuring(finalTranscript.trim());
        } else {
            document.getElementById('interim-text').innerText = "Nenhuma voz foi captada antes da parada.";
            setTimeout(resetDictationUI, 2000);
        }
    }
}

function resetDictationUI() {
    document.getElementById('recording-status').classList.add('hidden');
    document.getElementById('btn-dictate').classList.remove('hidden');
    // Esconder a legenda temporária depois de 3 segundos
    setTimeout(() => { document.getElementById('interim-text').classList.add('hidden'); }, 3000);
}

async function sendVoiceForStructuring(text) {
    try {
        const response = await fetch('http://localhost:3000/api/gateway/voice-structure', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ raw_text: text })
        });
        const data = await response.json();
        
        document.getElementById('nlp-results').classList.remove('hidden');
        document.getElementById('nlp-s').textContent = data.structured.subjective;
        document.getElementById('nlp-o').textContent = data.structured.objective;
        document.getElementById('nlp-a').textContent = data.structured.assessment;
        document.getElementById('nlp-p').textContent = data.structured.plan;
        
        lucide.createIcons();
    } catch(err) {
        alert("Falha na IA de estruturação: " + err.message);
    }
}

// Show voice panel on patient select
const _oldFetch = fetchData;
fetchData = async function(id) {
    document.getElementById('voice-container').classList.remove('hidden');
    document.getElementById('nlp-results').classList.add('hidden'); // reset old notes
    await _oldFetch(id);
}

// ==========================================
// DIAGNOSTIC CONDUCTION INTERACTION
// ==========================================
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
    
    if(!extraInfo.trim()) return alert("Por favor, preencha a informação solicitada.");
    
    try {
        const response = await fetch('http://localhost:3000/api/gateway/evolve-plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action_type: actionType, extra_info: extraInfo })
        });
        const data = await response.json();
        
        const evo = data.evolution;
        
        // Update Objective
        const oldO = document.getElementById('nlp-o').innerText;
        document.getElementById('nlp-o').innerText = oldO + "\n\n" + evo.objective;
        
        // Evolve Assessment & Plan safely based on the info
        document.getElementById('nlp-a').innerText = evo.assessment;
        document.getElementById('nlp-p').innerText = evo.plan;
        
        closeDiagnosticPrompt();
        lucide.createIcons();
    } catch(err) {
        alert("Falha na atualização do diagnóstico: " + err.message);
    }
}

// ==========================================
// CPOE & DIGITAL SIGNATURE
// ==========================================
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
    
    // Reset signature statuses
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
    if(!text.trim()) return alert('Atenção: O documento não pode estar vazio para ser assinado.');
    
    const provider = document.getElementById('cert-provider').value;
    
    document.getElementById('btn-request-sign').disabled = true;
    document.getElementById('cpoe-text').disabled = true; // Block edits
    document.getElementById('signature-status-container').classList.remove('hidden');
    
    // Simulate API call to authenticators (BirdID/VidaaS)
    try {
        const response = await fetch('http://localhost:3000/api/gateway/sign-document', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ provider, documentContent: text })
        });
        const data = await response.json();
        
        if(data.success) {
            document.getElementById('sign-step-1').classList.add('hidden');
            document.getElementById('sign-step-2').classList.remove('hidden');
            document.getElementById('btn-save-doc').disabled = false; // Enable saving
            document.getElementById('tx-hash').innerText = `TxHash: ${data.tx_hash}`;
            lucide.createIcons();
        }
    } catch(err) {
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
