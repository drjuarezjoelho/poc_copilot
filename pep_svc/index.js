const express = require('express');
const cors = require('cors');
const mockData = require('./mockData');

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

// Main endpoint logic for PEP context
app.get('/api/patients/:id/context', (req, res) => {
  const patientId = req.params.id;
  const patient = mockData[patientId];

  if (!patient) {
    return res.status(404).json({ error: "Paciente não encontrado" });
  }

  // Simulate network latency to test Copilot timeout logic if necessary
  setTimeout(() => res.json(patient), 200);
});

app.listen(PORT, () => {
  console.log(`[PEP_SVC] Mock Prontuário Eletrônico rodando na porta ${PORT}`);
});
