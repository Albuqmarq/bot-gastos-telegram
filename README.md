# Bot de gastos no Telegram

Automação que transforma mensagens comuns de um grupo do Telegram em um controle de gastos organizado no Google Sheets.

## O problema

Anotar gastos em planilha é chato. É preciso abrir o arquivo, achar a linha, preencher cada coluna e lembrar de fazer isso toda vez. Na prática, muita gente começa e desiste em poucos dias.

Mandar uma mensagem é bem mais fácil. O problema é que cada um escreve de um jeito: "50 conto no açougue", "paguei o aluguel, 1.200", "ontem gastei 150 de gasolina". Tratar tudo isso com regras fixas daria muito trabalho e quebraria fácil.

## A solução

A pessoa escreve o gasto no grupo, do jeito que fala. O bot entende a mensagem, separa quem gastou, com o quê, quanto, quando e em qual categoria, grava na planilha e confirma no grupo.

### Exemplo

Mensagem no grupo:

> marcone: água 30, laura: 120 veterinário

Resposta do bot:

> Anotado ✅
> Marcone: Água, R$ 30,00 (Moradia)
> Laura: Veterinário, R$ 120,00 (Pets)

Quando a mensagem não tem nome, como em "almoço 60", o gasto fica no nome configurado em `MEU_NOME`. Mensagens que não são gasto, como "bom dia" ou "vou comprar amanhã", são ignoradas.

Cada gasto vira uma linha com data, pessoa, descrição, local, categoria, valor e a mensagem original.

## Tecnologias

| Tecnologia | Uso no projeto |
|---|---|
| n8n | Monta e executa o fluxo da automação |
| Gemini | Entende o texto e devolve os dados em um formato fixo |
| Telegram Bot API | Recebe as mensagens e envia as respostas |
| Google Sheets API | Guarda os gastos |
| Node.js | Prepara o n8n e busca as mensagens no Telegram |
| Python | Mede o acerto da extração |
| Docker | Deixa o projeto fácil de rodar em qualquer computador |

## Como funciona

```mermaid
flowchart LR
    A[Grupo do Telegram] --> B[iniciar.mjs]
    B --> C[n8n]
    C <--> D[Gemini]
    C --> E[Google Sheets]
    C --> A
```

1. O script `n8n/iniciar.mjs` busca as mensagens novas no Telegram e entrega para o n8n.
2. O n8n confere se a mensagem veio do grupo certo e se ela já não foi registrada.
3. O Gemini devolve a lista de gastos. Se vier vazia, o fluxo para ali.
4. Cada gasto vira uma linha na planilha e o bot responde no grupo.

São três workflows. "Bot de gastos no Telegram" é o principal. "Extrair gastos" conversa com o Gemini. "Avaliar extração" serve para os testes e usa a mesma extração do bot, então o teste mede o que roda de verdade.

## Desafios e decisões

**Telegram em vez de WhatsApp.** O WhatsApp exigiria uma biblioteca não oficial, com risco de bloqueio do número. O Telegram tem API própria para bots.

**Endereço público.** O gatilho de Telegram do n8n precisa de um endereço na internet. Usei um túnel temporário no começo, mas ele chegou a levar 15 minutos para funcionar. Troquei por um script que pergunta ao Telegram se há mensagem nova. Ficou mais simples e o computador não fica exposto.

**Mensagens ao mesmo tempo.** Em um teste com quatro mensagens juntas, três se perderam porque disputaram o mesmo registro no banco. Agora elas entram em fila.

**Falhas.** Se o Gemini ou a planilha falhar, o bot avisa no grupo, para o gasto não sumir sem ninguém perceber.

## Resultados

O arquivo `avaliacao/mensagens.json` tem 36 mensagens com a resposta esperada: 24 com gasto e 12 sem. Coloquei alguns casos difíceis, como data relativa, compra parcelada, valor por extenso e uma mensagem que tenta enganar o modelo.

Com o bot ligado, rode:

```
python avaliacao/avaliar.py
```

Em 22/12/2026, com o gemini-3.5-flash-lite, as 36 saíram corretas. É um conjunto pequeno e parte dele se parece com os exemplos que estão no prompt, então o resultado mostra que as regras funcionam, mas não garante o mesmo acerto com qualquer mensagem.

## Segurança

As chaves ficam no `.env` e na pasta `segredos`, que estão no `.gitignore`. Os workflows deste repositório não têm token, ID de grupo nem ID de planilha, porque leem tudo do `.env`.

O painel do n8n só abre no próprio computador, e a entrada de mensagens exige uma senha sorteada a cada início.

No plano gratuito, o Google pode usar o texto enviado ao Gemini para melhorar seus produtos. Vale pensar nisso antes de mandar informação sensível.

## O que pratiquei

Automação com n8n, integração entre APIs, extração de dados de texto livre com modelo de linguagem, tratamento de erros, testes de qualidade da extração e cuidado com chaves e dados sensíveis.

## Limitações

O bot não lê áudio nem foto de comprovante. Editar ou apagar uma mensagem não muda a planilha. Ele só funciona com o computador ligado, e o Telegram guarda por até 24 horas o que foi enviado enquanto estava desligado.

## Próximos passos

Ler foto de comprovante e criar um comando `/resumo`, que responde com o total do mês por categoria.

## Como rodar

Você precisa de Docker, uma conta no Telegram e uma conta Google.

### Telegram

1. No @BotFather, mande `/newbot` e guarde o token.
2. Mande `/setprivacy`, escolha o bot e clique em Disable. Sem isso ele não lê as mensagens do grupo.
3. Crie um grupo e adicione o bot.

### Gemini

Crie uma chave em https://aistudio.google.com/apikey.

### Planilha

1. Crie uma planilha no Google Sheets e chame a aba de `Gastos`.
2. Na linha 1, coloque estes títulos, um por coluna: Data, Quem, O que, Onde, Categoria, Valor, Mensagem original, ID da mensagem.
3. Guarde o ID da planilha, que fica na URL entre `/d/` e `/edit`.

### Conta de serviço

1. No Google Cloud, crie um projeto e ative a Google Sheets API e a Google Drive API.
2. Crie uma conta de serviço e gere uma chave JSON para ela.
3. Salve o arquivo como `segredos/google.json`.
4. Compartilhe a planilha com o e-mail da conta de serviço, como Editor.

### Ligar

Copie `.env.example` para `.env` e preencha tudo, menos `GRUPO_ID`. Depois rode:

```
docker compose up -d
docker compose logs -f n8n
```

Quando aparecer "Bot no ar", mande `/id` no grupo. Coloque o número da resposta em `GRUPO_ID` e rode `docker compose up -d` de novo.

O painel do n8n fica em http://localhost:5678. Para desligar, use `docker compose stop`.
