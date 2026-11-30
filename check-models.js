// Check available models for your API key
require('dotenv').config({ path: '.env.local' });

const API_KEY = process.env.LLM_API_KEY;
const BASE_URL = process.env.LLM_API_BASE_URL;

console.log('Fetching available models from Groq...\n');

async function checkModels() {
  try {
    const response = await fetch(`${BASE_URL}/models`, {
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
      },
    });

    const data = await response.json();
    
    if (!response.ok) {
      console.error('❌ Error:', data.error?.message || data);
      return;
    }

    console.log('✅ Available models for your API key:\n');
    data.data.forEach(model => {
      console.log(`- ${model.id}`);
    });
  } catch (err) {
    console.error('❌ ERROR:', err.message);
  }
}

checkModels();
