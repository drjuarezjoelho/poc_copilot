const patients = {
  "1": {
    id: "1",
    name: "João Silva",
    age: 65,
    gender: "M",
    conditions: ["Hipertensão Arterial Sistêmica", "Diabetes Mellitus Tipo 2"],
    allergies: ["Penicilina"],
    currentMedications: [
      { name: "Losartana", dose: "50mg", frequency: "1x ao dia" },
      { name: "Metformina", dose: "850mg", frequency: "2x ao dia" }
    ],
    recentEncounters: [
      {
        date: "2026-02-15",
        type: "Consulta Ambulatorial",
        notes: "Paciente relata episódios esporádicos de tontura matinal. PA medida: 140/90. Glicemia de jejum 130 mg/dL. Mantida conduta medicamentosa e solicitado retorno em 30 dias com MAPA."
      }
    ],
    history: "Paciente tabagista (1 maço/dia por 30 anos, parou há 5 anos). Pai falecido por IAM aos 70 anos.",
    vitalSigns: {
      temperature: "36.8",
      bloodPressure: "135/85",
      heartRate: "78",
      weight: "82kg"
    }
  },
  "2": {
    id: "2",
    name: "Maria Oliveira",
    age: 42,
    gender: "F",
    conditions: ["Asma Brônquica", "Hipotireoidismo"],
    allergies: ["Dipirona"],
    currentMedications: [
      { name: "Levotiroxina", dose: "50mcg", frequency: "1x ao dia pela manhã" },
      { name: "Alenia", dose: "12/400mcg", frequency: "12/12h" }
    ],
    recentEncounters: [
      {
        date: "2026-03-10",
        type: "Pronto-Atendimento",
        notes: "Deu entrada com crise asmática leve. Fez uso de salbutamol na emergência com boa resposta. Alta com prescrição de corticoide oral por 5 dias."
      }
    ],
    history: "Nega cirurgias prévias. Gesta 2 Para 2. Pratica atividade física regular.",
    vitalSigns: {
      temperature: "36.5",
      bloodPressure: "110/70",
      heartRate: "88",
      weight: "65kg"
    }
  }
};

module.exports = patients;
