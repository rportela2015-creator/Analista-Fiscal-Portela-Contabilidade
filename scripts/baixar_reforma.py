#!/usr/bin/env python3
"""Baixa as tabelas da Reforma Tributária do Consumo (IBS/CBS/IS) em data/raw/reforma.

Fonte primária: dados abertos da Calculadora de Tributos do Consumo (RFB/SEFaz),
    {base}/calculadora/dados-abertos/...

Separa datas publicadas pela API oficial (2026-01-01 para alíquotas; 2026/2027 para
situações tributárias) de projeções futuras (2027/2029/2033) onde HTTP 404 é registrado
explicitamente como `nao_publicado_pela_api` sem sobrescrever cache nem silenciar erros.
"""
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

BASE = "https://consumo.tributos.gov.br/servico/calcular-tributos-consumo/api/calculadora/dados-abertos"
RAW = Path(__file__).resolve().parents[1] / "data" / "raw" / "reforma"
RAW.mkdir(parents=True, exist_ok=True)

# datas de corte: 2026 = fase de teste; 2027 = situações de IS válidas
DATES = ["2026-01-01", "2027-01-01"]
PUBLISHED_RATE_DATES = ["2026-01-01"]
PROJECTED_RATE_DATES = ["2027-01-01", "2029-01-01", "2033-01-01"]
ALL_RATE_DATES = PUBLISHED_RATE_DATES + PROJECTED_RATE_DATES
MIN_UFS_COMPLETO = 27

FALHAS: dict[str, str] = {}
NAO_PUBLICADO_PELA_API: dict[str, dict] = {}


def write_json_atomic(dest: Path, data: object, *, indent: int | None = None) -> None:
    tmp = dest.with_suffix(f"{dest.suffix}.tmp")
    text = json.dumps(data, ensure_ascii=False, indent=indent)
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, dest)


def get(url: str) -> tuple[bool, bytes, int | None, str]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "classificador-ncm/1.0",
            "Accept": "application/json, text/html, */*",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return True, r.read(), getattr(r, "status", 200), ""
    except urllib.error.HTTPError as e:
        return False, b"", e.code, f"HTTPError: HTTP Error {e.code}: {e.reason}"
    except Exception as e:                                    # noqa: BLE001
        return False, b"", None, f"{type(e).__name__}: {e}"


def fetch_json(
    path: str,
    dest: Path,
    *,
    query: str = "",
    allow_404_as_unpublished: bool = False,
    unpublished_key: str = "",
) -> bool:
    forcar = "--forcar" in sys.argv
    if dest.exists() and dest.stat().st_size > 8 and not forcar:
        print(f"  = {dest.name:34s} já existe ({dest.stat().st_size // 1024} KB)")
        return True

    url = f"{BASE}{path}?{query}" if query else f"{BASE}{path}"
    ok, blob, status_code, err_msg = get(url)
    if not ok or not blob:
        if allow_404_as_unpublished and status_code == 404:
            key = unpublished_key or dest.stem
            NAO_PUBLICADO_PELA_API[key] = {
                "status": "nao_publicado_pela_api",
                "url": url,
                "cache_local_preservado": dest.exists(),
            }
            aviso_cache = " (cache local preservado)" if dest.exists() else ""
            print(f"  ~ {dest.name:34s} não publicado pela API (HTTP 404){aviso_cache}")
            return False
        FALHAS[url] = err_msg or "resposta vazia"
        print(f"  ! {dest.name:34s} FALHOU ({err_msg})")
        return False

    try:
        data = json.loads(blob.decode("utf-8"))
    except Exception as e:                                      # noqa: BLE001
        FALHAS[url] = f"resposta não é JSON válido: {e}"
        print(f"  ! {dest.name:34s} resposta não é JSON")
        return False

    write_json_atomic(dest, data)
    n = len(data) if isinstance(data, list) else 1
    print(f"  + {dest.name:34s} {n} registro(s) · {dest.stat().st_size // 1024} KB")
    return True


def uf_cache_valido(dest: Path) -> bool:
    if not dest.exists() or dest.stat().st_size <= 8:
        return False
    try:
        cached = json.loads(dest.read_text(encoding="utf-8"))
        return isinstance(cached, list) and len(cached) >= MIN_UFS_COMPLETO
    except Exception:                                          # noqa: BLE001
        return False


def main() -> int:
    print("Reforma Tributária do Consumo — dados abertos da Calculadora (RFB):")
    forcar = "--forcar" in sys.argv
    ok = {}
    for d in DATES:
        y = d[:4]
        ok[f"situacoes_cbsibs_{y}"] = fetch_json(
            "/situacoes-tributarias/cbs-ibs",
            RAW / f"situacoes_cbsibs_{y}.json",
            query=f"data={d}",
        )
        if y >= "2027":
            ok[f"situacoes_is_{y}"] = fetch_json(
                "/situacoes-tributarias/imposto-seletivo",
                RAW / f"situacoes_is_{y}.json",
                query=f"data={d}",
            )

    ok["fundamentacoes_2026"] = fetch_json(
        "/fundamentacoes-legais", RAW / "fundamentacoes_legais.json", query=f"data={DATES[0]}"
    )
    ok["transferencias_cbs"] = fetch_json("/transferencias-cbs", RAW / "transferencias_cbs.json")
    ok["transferencias_ibs"] = fetch_json("/transferencias-ibs", RAW / "transferencias_ibs.json")
    ok["ufs"] = fetch_json("/ufs", RAW / "ufs.json")

    # CBS (União) por ano — separa data publicada (2026) de projeções futuras (2027/2029/2033)
    for d in ALL_RATE_DATES:
        y = d[:4]
        is_projected = d in PROJECTED_RATE_DATES
        ok[f"aliquota_uniao_{y}"] = fetch_json(
            "/aliquota-uniao",
            RAW / f"aliquota_uniao_{y}.json",
            query=f"data={d}",
            allow_404_as_unpublished=is_projected,
            unpublished_key=f"aliquota_uniao_{y}",
        )

    # cClassTrib por CST (18 CSTs)
    print("Tabela cClassTrib (1 por CST):")
    csts = (
        json.loads((RAW / f"situacoes_cbsibs_{DATES[0][:4]}.json").read_text(encoding="utf-8"))
        if (RAW / f"situacoes_cbsibs_{DATES[0][:4]}.json").exists()
        else []
    )
    for c in csts:
        code = c["codigo"]
        key = f"classificacoes_cbsibs_{code}"
        fetch_json("/classificacoes-tributarias/cbs-ibs/" + code, RAW / f"{key}.json", query=f"data={DATES[0]}")

    for c in (
        []
        if not (RAW / f"situacoes_is_{DATES[1][:4]}.json").exists()
        else json.loads((RAW / f"situacoes_is_{DATES[1][:4]}.json").read_text(encoding="utf-8"))
    ):
        fetch_json(
            f"/classificacoes-tributarias/imposto-seletivo/{c['codigo']}",
            RAW / f"classificacoes_is_{c['codigo']}.json",
            query=f"data={DATES[1]}",
        )

    # Alíquotas de referência IBS por UF — respeita cache salvo --forcar e exige >= 27 UFs antes de gravar
    print("Alíquotas de referência IBS por UF:")
    ufs = json.loads((RAW / "ufs.json").read_text(encoding="utf-8")) if (RAW / "ufs.json").exists() else []
    for d in ALL_RATE_DATES:
        y = d[:4]
        dest_uf = RAW / f"aliquota_uf_{y}.json"
        if not forcar and uf_cache_valido(dest_uf):
            cached_len = len(json.loads(dest_uf.read_text(encoding="utf-8")))
            print(f"  = {dest_uf.name:34s} já existe ({cached_len} UFs em cache)")
            ok[f"aliquota_uf_{y}"] = True
            continue

        is_projected = d in PROJECTED_RATE_DATES
        amostra = []
        uf_404_count = 0
        uf_erros: list[str] = []
        for u in ufs:
            url_uf = f"{BASE}/aliquota-uf?data={d}&codigoUf={u['codigo']}"
            ok2, blob2, status2, err2 = get(url_uf)
            if ok2 and blob2:
                try:
                    parsed = json.loads(blob2.decode("utf-8"))
                    amostra.append({
                        "uf": u["sigla"],
                        "nome": u["nome"],
                        "codigo": u["codigo"],
                        "aliquotaReferencia": parsed["aliquotaReferencia"],
                    })
                except Exception as e:                          # noqa: BLE001
                    uf_erros.append(f"{u['sigla']}: JSON inválido ({e})")
                    FALHAS[url_uf] = f"JSON inválido: {e}"
            elif is_projected and status2 == 404:
                uf_404_count += 1
            else:
                uf_erros.append(f"{u['sigla']}: {err2 or f'HTTP {status2}'}")
                FALHAS[url_uf] = err2 or f"HTTP {status2}"

        if len(amostra) >= MIN_UFS_COMPLETO:
            write_json_atomic(dest_uf, amostra)
            ok[f"aliquota_uf_{y}"] = True
            print(f"  + {dest_uf.name:34s} {len(amostra)} UFs")
        elif is_projected and uf_404_count > 0 and not uf_erros and len(amostra) == 0:
            ok[f"aliquota_uf_{y}"] = False
            NAO_PUBLICADO_PELA_API[f"aliquota_uf_{y}"] = {
                "status": "nao_publicado_pela_api",
                "total_ufs_404": uf_404_count,
                "cache_local_preservado": dest_uf.exists(),
            }
            aviso_cache = " (cache local preservado)" if dest_uf.exists() else ""
            print(f"  ~ {dest_uf.name:34s} não publicado pela API ({uf_404_count} UFs HTTP 404){aviso_cache}")
        else:
            ok[f"aliquota_uf_{y}"] = False
            FALHAS[f"aliquota_uf_{y}"] = (
                f"Coleta parcial/incompleta ({len(amostra)}/{len(ufs)} UFs; mínimo {MIN_UFS_COMPLETO}). "
                f"Erros: {'; '.join(uf_erros[:5]) or 'HTTP 404'}"
            )
            print(
                f"  ! {dest_uf.name:34s} coleta parcial descartada ({len(amostra)}/{len(ufs)} UFs); "
                f"arquivo anterior {'preservado' if dest_uf.exists() else 'ausente'}"
            )

    if not (RAW / f"situacoes_cbsibs_{DATES[0][:4]}.json").exists():
        print("\nERRO: sem as situações tributárias oficiais — não dá para gerar a tabela.", file=sys.stderr)
        return 2

    write_json_atomic(
        RAW / "fontes_reforma.json",
        {
            "gerado_em": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
            "base": BASE,
            "datas": DATES,
            "datas_aliquotas_publicadas": PUBLISHED_RATE_DATES,
            "datas_aliquotas_projetadas": PROJECTED_RATE_DATES,
            "falhas": FALHAS,
            "nao_publicado_pela_api": NAO_PUBLICADO_PELA_API,
            "ok": {k: bool(v) for k, v in ok.items()},
        },
        indent=1,
    )
    if NAO_PUBLICADO_PELA_API:
        print(f"\nINFO: {len(NAO_PUBLICADO_PELA_API)} conjunto(s) de alíquotas futuras ainda não publicados pela API RFB (404).")
    if FALHAS:
        print(f"\nAVISO: {len(FALHAS)} falha(s) real(is) de coleta registrada(s) em fontes_reforma.json.")
    print("OK: tabelas da reforma em", RAW)
    return 0


if __name__ == "__main__":
    sys.exit(main())
