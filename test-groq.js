// Test Groq API
require('dotenv').config({ path: '.env.local' });

const API_KEY = process.env.LLM_API_KEY;
const BASE_URL = process.env.LLM_API_BASE_URL;
const MODEL = process.env.LLM_MODEL;

console.log('Testing Groq API...');
console.log('API Key:', API_KEY ? `${API_KEY.slice(0, 15)}...` : 'MISSING');
console.log('Base URL:', BASE_URL);
console.log('Model:', MODEL);
console.log('---');

async function testGroq() {
  try {
    const response = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'user', content: 'Halo, balas singkat saja.' }
        ],
        max_tokens: 50,
      }),
    });

    const text = await response.text();
    console.log('Status:', response.status);
    console.log('Response:', text);

    if (!response.ok) {
      console.error('❌ GAGAL - Provider menolak permintaan');
      const data = JSON.parse(text);
      if (data.error) {
        console.error('Error:', data.error.message || data.error);
      }
    } else {
      const data = JSON.parse(text);
      console.log('✅ SUKSES - AI merespons:', data.choices?.[0]?.message?.content);
    }
  } catch (err) {
    console.error('❌ ERROR:', err.message);
  }
}

testGroq();
