#!/usr/bin/env bash
# ==============================================================================
# Script de Construção da Base SQLite Oficial RTC - Receita Federal do Brasil
# Governança: services/rfb-manifest.json
# ==============================================================================

set -euo pipefail

OUTPUT_DIR="/output"
TARGET_DB="${OUTPUT_DIR}/rtc-oficial.db"
TARGET_DB_ALIAS="${OUTPUT_DIR}/calculadora-pro.db"
SHA_FILE="${OUTPUT_DIR}/rtc-oficial.db.sha256"
META_FILE="${OUTPUT_DIR}/meta-rtc.json"
SQL_BASE_DIR="/app/sql"

COMMIT_REGIME_REGULAR="${COMMIT_REGIME_REGULAR:-f1eebd7ce3157423b1a6aaca7dc1d6c3395452c4}"
FORCE_REBUILD="${FORCE_REBUILD:-false}"

echo "======================================================================"
echo " [RTC DB BUILDER] Verificando/gerando base de dados SQLite oficial"
echo " Commit Regime Regular: ${COMMIT_REGIME_REGULAR}"
echo " Force Rebuild: ${FORCE_REBUILD}"
echo " Destino: ${TARGET_DB}"
echo "======================================================================"

mkdir -p "${OUTPUT_DIR}"

# Localiza scripts de migração (suporta /app/sql ou /app/flyway/sql ou .upstream)
if [ -d "${SQL_BASE_DIR}/criacao" ]; then
    CRIACAO_DIR="${SQL_BASE_DIR}/criacao"
    MANUTENCAO_DIR="${SQL_BASE_DIR}/manutencao"
elif [ -d "/app/flyway/sql/criacao" ]; then
    CRIACAO_DIR="/app/flyway/sql/criacao"
    MANUTENCAO_DIR="/app/flyway/sql/manutencao"
elif [ -d "/app/.upstream/flyway/sql/criacao" ]; then
    CRIACAO_DIR="/app/.upstream/flyway/sql/criacao"
    MANUTENCAO_DIR="/app/.upstream/flyway/sql/manutencao"
else
    echo "[-] ERRO: Diretório de migrações Flyway não encontrado!"
    echo "    Procurado em: ${SQL_BASE_DIR}, /app/flyway/sql, /app/.upstream/flyway/sql"
    exit 1
fi

EXPECTED_MIGRATIONS=$(find "${MANUTENCAO_DIR}" -maxdepth 1 -type f -name 'V*.sql' | wc -l | tr -d ' ')

# Fast-path idempotente: se banco e metadados já existirem, baterem com versão/migrações e schema TIPO_DFE OK, não toca no volume ativo
if [ "${FORCE_REBUILD}" != "true" ] && [ -s "${TARGET_DB}" ] && [ -s "${TARGET_DB_ALIAS}" ] && [ -f "${META_FILE}" ]; then
    CURRENT_COMMIT=$(jq -r '.commitRegimeRegular // ""' "${META_FILE}" 2>/dev/null || echo "")
    CURRENT_MIGRATIONS=$(jq -r '.totalMigracoesAplicadas // 0' "${META_FILE}" 2>/dev/null || echo "0")
    HAS_TPDF_COL=$(sqlite3 "${TARGET_DB}" "PRAGMA table_info(TIPO_DFE);" 2>/dev/null | grep -c "TPDF_B_POSSUI_TRATAMENTO_CALCULADORA" || true)

    if [ "${CURRENT_COMMIT}" = "${COMMIT_REGIME_REGULAR}" ] && [ "${CURRENT_MIGRATIONS}" = "${EXPECTED_MIGRATIONS}" ] && [ "${HAS_TPDF_COL}" -ge 1 ]; then
        echo "[+] Base SQLite já atualizada e íntegra (commit=${CURRENT_COMMIT}, migrações=${CURRENT_MIGRATIONS}/${EXPECTED_MIGRATIONS}, coluna TPDF_B_POSSUI_TRATAMENTO_CALCULADORA presente)."
        echo "[+] Fast-path idempotente ativado: encerrando sem tocar no banco em uso."
        exit 0
    fi
    echo "[!] Banco existente desatualizado ou incompleto (commit=${CURRENT_COMMIT}, migrações=${CURRENT_MIGRATIONS}/${EXPECTED_MIGRATIONS}, has_tpdf=${HAS_TPDF_COL}). Reconstruindo em área temporária..."
fi

echo "[+] Diretório de criação: ${CRIACAO_DIR}"
echo "[+] Diretório de manutenção: ${MANUTENCAO_DIR}"

# Área de trabalho isolada em /tmp para construção atômica sem tocar em /output durante migrações
WORK_DIR="$(mktemp -d /tmp/rtc-db-build.XXXXXX)"
trap 'rm -rf "${WORK_DIR}"' EXIT

TMP_DB="${WORK_DIR}/rtc-oficial.db"
TMP_ALIAS="${WORK_DIR}/calculadora-pro.db"
TMP_SHA="${WORK_DIR}/rtc-oficial.db.sha256"
TMP_META="${WORK_DIR}/meta-rtc.json"

# 1. Executa beforeMigrate se existir
if [ -f "${CRIACAO_DIR}/beforeMigrate.sql" ]; then
    echo "[+] Executando callback beforeMigrate.sql..."
    sqlite3 "${TMP_DB}" < "${CRIACAO_DIR}/beforeMigrate.sql"
fi

# 2. Executa Baseline B0001
BASELINE_SQL="${CRIACAO_DIR}/B0001__sistema_tributario_completo.sql"
if [ -f "${BASELINE_SQL}" ]; then
    echo "[+] Aplicando Baseline B0001__sistema_tributario_completo.sql..."
    sqlite3 "${TMP_DB}" < "${BASELINE_SQL}"
else
    echo "[-] ERRO: Baseline B0001 não encontrado em ${CRIACAO_DIR}!"
    exit 1
fi

# 3. Executa Migrações Versionadas em ordem alfanumérica estrita (V0002 -> V0073+)
echo "[+] Aplicando migrações versionadas de manutenção..."
MIGRATION_COUNT=0
for sql_file in $(ls "${MANUTENCAO_DIR}"/V*.sql | sort -V); do
    if [ -f "${sql_file}" ]; then
        echo "    -> $(basename "${sql_file}")"
        sqlite3 "${TMP_DB}" < "${sql_file}"
        MIGRATION_COUNT=$((MIGRATION_COUNT + 1))
    fi
done
echo "[+] Total de migrações V*.sql aplicadas: ${MIGRATION_COUNT}"

# 4. Executa afterMigrate se existir
if [ -f "${CRIACAO_DIR}/afterMigrate.sql" ]; then
    echo "[+] Executando callback afterMigrate.sql..."
    sqlite3 "${TMP_DB}" < "${CRIACAO_DIR}/afterMigrate.sql"
fi

# 4b. Valida schema crítico antes de publicar (TIPO_DFE.TPDF_B_POSSUI_TRATAMENTO_CALCULADORA)
if ! sqlite3 "${TMP_DB}" "PRAGMA table_info(TIPO_DFE);" | grep -q "TPDF_B_POSSUI_TRATAMENTO_CALCULADORA"; then
    echo "[-] ERRO CRÍTICO: Coluna TPDF_B_POSSUI_TRATAMENTO_CALCULADORA ausente em TIPO_DFE após migrações!"
    exit 1
fi

# 5. Otimização e Encolhimento Final (VACUUM + PRAGMA optimize)
echo "[+] Executando VACUUM e otimização de índices..."
sqlite3 "${TMP_DB}" "VACUUM; PRAGMA optimize;"

# 6. Cria cópia / alias calculadora-pro.db para retrocompatibilidade com ADR001/ADR004
echo "[+] Gerando cópia/alias para calculadora-pro.db..."
cp "${TMP_DB}" "${TMP_ALIAS}"

# 7. Calcula SHA-256
echo "[+] Calculando SHA-256 do arquivo gerado..."
(cd "${WORK_DIR}" && sha256sum "rtc-oficial.db") > "${TMP_SHA}"
SHA_HASH=$(awk '{print $1}' "${TMP_SHA}")
echo "[+] Checksum SHA-256: ${SHA_HASH}"

# 8. Grava metadados meta-rtc.json
GERADO_EM=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
cat <<EOF > "${TMP_META}"
{
  "versaoManifesto": "1.0.0",
  "banco": "rtc-oficial.db",
  "alias": "calculadora-pro.db",
  "commitRegimeRegular": "${COMMIT_REGIME_REGULAR}",
  "geradoEm": "${GERADO_EM}",
  "sha256": "${SHA_HASH}",
  "totalMigracoesAplicadas": ${MIGRATION_COUNT},
  "modoAcessoRecomendado": "mode=ro"
}
EOF

# 9. Staging no mesmo filesystem /output, chmod 644 e publicação atômica via mv -f
STAGE_DB="${OUTPUT_DIR}/.rtc-oficial.db.tmp.$$"
STAGE_ALIAS="${OUTPUT_DIR}/.calculadora-pro.db.tmp.$$"
STAGE_SHA="${OUTPUT_DIR}/.rtc-oficial.db.sha256.tmp.$$"
STAGE_META="${OUTPUT_DIR}/.meta-rtc.json.tmp.$$"

cp "${TMP_DB}" "${STAGE_DB}"
cp "${TMP_ALIAS}" "${STAGE_ALIAS}"
cp "${TMP_SHA}" "${STAGE_SHA}"
cp "${TMP_META}" "${STAGE_META}"

chmod 644 "${STAGE_DB}" "${STAGE_ALIAS}" "${STAGE_SHA}" "${STAGE_META}"

mv -f "${STAGE_DB}" "${TARGET_DB}"
mv -f "${STAGE_ALIAS}" "${TARGET_DB_ALIAS}"
mv -f "${STAGE_SHA}" "${SHA_FILE}"
mv -f "${STAGE_META}" "${META_FILE}"

echo "======================================================================"
echo " [RTC DB BUILDER] Base SQLite gerada atomicamente em ${TARGET_DB}!"
echo " Metadados salvos em ${META_FILE}"
echo "======================================================================"
exit 0
