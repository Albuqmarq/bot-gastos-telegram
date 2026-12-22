// Prepara o n8n antes de ligar: cria as credenciais, importa os workflows
// na primeira vez e depois entrega ao n8n as mensagens que chegam no Telegram.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const BANCO = '/home/node/.n8n/database.sqlite';
const MARCA = '/home/node/.n8n/workflows-v3-importados';
const ENTRADA = 'http://localhost:5678/webhook/telegram';
const WORKFLOWS = ['extrairGastos', 'avaliarExtracao', 'botGastosTelegram'];

function parar(mensagem) {
  console.error(`\nERRO: ${mensagem}\n`);
  process.exit(1);
}

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

function n8n(...args) {
  const { status, stdout, stderr } = spawnSync('n8n', args, { encoding: 'utf8' });
  const saida = stdout + stderr;
  // o import do n8n sai com código 0 mesmo quando dá erro, por isso olho o texto
  if (status !== 0 || /error occurred/i.test(saida)) {
    parar(`o comando "n8n ${args[0]}" falhou:\n${saida.slice(-3000)}`);
  }
}

async function n8nNoAr() {
  for (let tentativa = 0; tentativa < 180; tentativa++) {
    const resposta = await fetch('http://localhost:5678/healthz/readiness').catch(() => null);
    if (resposta?.ok) return;
    await esperar(1000);
  }
  parar('o n8n não ligou. Rode docker compose up -d de novo');
}

// O n8n só cria o banco e a chave de criptografia quando liga.
// Sem isso não dá para importar credenciais, então na primeira vez ele liga e desliga.
async function criarBanco() {
  console.log('Primeira vez: criando o banco do n8n, leva cerca de um minuto...');
  const processo = spawn('n8n', ['start'], { stdio: 'ignore' });
  const saiu = new Promise((ok) => processo.on('exit', ok));
  await n8nNoAr();
  processo.kill('SIGTERM');
  await saiu;
}

function lerConfiguracao() {
  const faltando = ['TELEGRAM_TOKEN', 'GEMINI_API_KEY', 'PLANILHA_ID'].filter(
    (nome) => !process.env[nome]?.trim(),
  );
  if (faltando.length) parar(`preencha no arquivo .env: ${faltando.join(', ')}`);

  const arquivo = '/projeto/segredos/google.json';
  if (!existsSync(arquivo)) parar('coloque a chave da conta de serviço em segredos/google.json');
  let google;
  try {
    google = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    parar('o arquivo segredos/google.json não é um JSON válido');
  }
  if (!google.client_email || !google.private_key) {
    parar('segredos/google.json não parece ser a chave de uma conta de serviço');
  }
  return google;
}

function importarCredenciais(google, segredo) {
  const credenciais = [
    {
      id: 'credTelegram',
      name: 'Telegram',
      type: 'telegramApi',
      data: {
        accessToken: process.env.TELEGRAM_TOKEN.trim(),
        baseUrl: 'https://api.telegram.org',
      },
    },
    {
      id: 'credGemini',
      name: 'Gemini',
      type: 'googlePalmApi',
      data: {
        host: 'https://generativelanguage.googleapis.com',
        apiKey: process.env.GEMINI_API_KEY.trim(),
      },
    },
    {
      id: 'credGoogleSheets',
      name: 'Google Sheets',
      type: 'googleApi',
      data: { email: google.client_email, privateKey: google.private_key },
    },
    {
      id: 'credEntrada',
      name: 'Entrada do bot',
      type: 'httpHeaderAuth',
      data: { name: 'X-Segredo', value: segredo },
    },
  ];
  // o n8n guarda as credenciais criptografadas, por isso o arquivo é apagado logo depois
  const temporario = '/tmp/credenciais.json';
  writeFileSync(temporario, JSON.stringify(credenciais), { mode: 0o600 });
  n8n('import:credentials', `--input=${temporario}`);
  rmSync(temporario);
}

function importarWorkflows() {
  for (const id of WORKFLOWS) {
    n8n('import:workflow', `--input=/projeto/n8n/workflows/${id}.json`);
    n8n('publish:workflow', `--id=${id}`);
  }
  writeFileSync(MARCA, new Date().toISOString());
}

async function telegram(token, metodo, dados) {
  const resposta = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados),
    signal: AbortSignal.timeout(60000),
  });
  const { ok, result, description } = await resposta.json();
  if (ok) return result;
  if ([401, 404].includes(resposta.status)) {
    parar('o Telegram recusou o token. Confira TELEGRAM_TOKEN no .env');
  }
  throw new Error(description);
}

async function entregarAoN8n(update, segredo) {
  const resposta = await fetch(ENTRADA, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Segredo': segredo },
    body: JSON.stringify(update),
  });
  if (!resposta.ok) throw new Error(`o n8n respondeu ${resposta.status}`);
}

// Pergunta ao Telegram se há mensagem nova. Cada pergunta fica aberta até 50
// segundos, então a mensagem chega na hora e não é preciso ter endereço público.
async function buscarMensagens(token, segredo) {
  let proxima = 0;
  let conectado = false;
  while (true) {
    try {
      // o Telegram não deixa buscar mensagens se houver um webhook cadastrado
      if (!conectado) await telegram(token, 'deleteWebhook', {});
      const updates = await telegram(token, 'getUpdates', {
        offset: proxima,
        timeout: conectado ? 50 : 0,
        allowed_updates: ['message'],
      });
      if (!conectado) console.log('Bot no ar. Painel do n8n: http://localhost:5678');
      conectado = true;
      for (const update of updates) {
        await entregarAoN8n(update, segredo);
        // só avança depois da entrega, para não perder mensagem se o n8n falhar
        proxima = update.update_id + 1;
      }
    } catch (erro) {
      console.error(`Falha ao buscar mensagens, tentando de novo: ${erro.message}`);
      await esperar(5000);
    }
  }
}

const google = lerConfiguracao();
// senha entre este script e o n8n, trocada a cada início
const segredo = randomUUID();
if (!existsSync(BANCO)) await criarBanco();
console.log('Atualizando as credenciais...');
importarCredenciais(google, segredo);
// os workflows entram só uma vez, para não apagar o que for editado no painel
if (!existsSync(MARCA)) importarWorkflows();

// as expressões do n8n enxergam as variáveis de ambiente, então as chaves saem daqui
const { TELEGRAM_TOKEN, GEMINI_API_KEY, ...ambiente } = process.env;
const processo = spawn('n8n', ['start'], { stdio: 'inherit', env: ambiente });
for (const sinal of ['SIGTERM', 'SIGINT']) process.on(sinal, () => processo.kill(sinal));
processo.on('exit', (codigo) => process.exit(codigo ?? 0));

await n8nNoAr();
await buscarMensagens(TELEGRAM_TOKEN.trim(), segredo);
