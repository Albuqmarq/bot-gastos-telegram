"""Mede o acerto da extração de gastos.

Manda cada mensagem de mensagens.json para o mesmo workflow que o bot usa
e compara a resposta com o esperado. O bot precisa estar ligado.

Uso: python avaliacao/avaliar.py
"""

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

PASTA = Path(__file__).parent
URL = "http://localhost:5678/webhook/avaliar"
# data fixa, para "ontem" e "sábado passado" terem sempre a mesma resposta
DATA = "2026-03-18 (quarta-feira)"


def extrair(mensagem):
    corpo = json.dumps({"mensagem": mensagem, "data": DATA}).encode()
    pedido = urllib.request.Request(
        URL, data=corpo, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(pedido, timeout=120) as resposta:
        return json.load(resposta)["gastos"]


def chave(gasto, campos):
    valores = []
    for campo in campos:
        valor = gasto[campo]
        valores.append(round(float(valor), 2) if campo == "valor" else valor)
    return tuple(valores)


def iguais(esperado, obtido, campos):
    """Compara as listas sem ligar para a ordem dos gastos."""
    return sorted(chave(g, campos) for g in esperado) == sorted(
        chave(g, campos) for g in obtido
    )


def porcentagem(certos, total):
    return f"{certos}/{total} ({100 * certos / total:.0f}%)"


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--intervalo",
        type=float,
        default=4,
        help="segundos entre mensagens, para respeitar o limite gratuito do Gemini",
    )
    args = parser.parse_args()

    testes = json.loads((PASTA / "mensagens.json").read_text(encoding="utf-8"))
    resultados = []

    for i, teste in enumerate(testes, 1):
        if i > 1:
            time.sleep(args.intervalo)
        try:
            obtido = extrair(teste["mensagem"])
        except urllib.error.HTTPError as erro:
            print(f"{i:2} FALHA {teste['mensagem']} (HTTP {erro.code})")
            resultados.append({**teste, "obtido": None})
            continue
        except urllib.error.URLError as erro:
            sys.exit(f"Não consegui falar com o n8n em {URL}: {erro.reason}")

        certo = iguais(teste["esperado"], obtido, ["quem", "valor", "data", "categoria"])
        print(f"{i:2} {'ok   ' if certo else 'ERROU'} {teste['mensagem']}")
        if not certo:
            print(f"     esperado: {teste['esperado']}")
            print(f"     obtido:   {obtido}")
        resultados.append({**teste, "obtido": obtido})

    respondidos = [r for r in resultados if r["obtido"] is not None]
    com_gasto = [r for r in respondidos if r["esperado"]]
    sem_gasto = [r for r in respondidos if not r["esperado"]]

    def contar(lista, campos):
        certos = sum(iguais(r["esperado"], r["obtido"], campos) for r in lista)
        return porcentagem(certos, len(lista)) if lista else "sem dados"

    print()
    print("Tudo certo:", contar(respondidos, ["quem", "valor", "data", "categoria"]))
    print("Ignorou o que não é gasto:", contar(sem_gasto, ["valor"]))
    print("Nas mensagens com gasto:")
    print("  quantidade e valor:", contar(com_gasto, ["valor"]))
    print("  valor e data:", contar(com_gasto, ["valor", "data"]))
    print("  valor e pessoa:", contar(com_gasto, ["valor", "quem"]))
    print("  valor e categoria:", contar(com_gasto, ["valor", "categoria"]))
    falhas = len(resultados) - len(respondidos)
    if falhas:
        print(f"Sem resposta: {falhas} (não entraram na conta)")

    saida = PASTA / "resultado.json"
    saida.write_text(
        json.dumps(resultados, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\nDetalhes em {saida}")


if __name__ == "__main__":
    main()
