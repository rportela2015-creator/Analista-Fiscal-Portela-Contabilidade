# -*- coding: utf-8 -*-
"""
MCM - Cliente Unificado da API Google Gemini (SDK oficial `google-genai`)
Reutilizável para Saídas Estruturadas (Structured Outputs via Pydantic).
"""

import logging
import os
from pathlib import Path
from typing import Type, TypeVar, Optional, Dict, Any

from pydantic import BaseModel

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("GeminiClient")

T = TypeVar("T", bound=BaseModel)

DEFAULT_EXTRACTOR_MODEL = "gemini-2.5-flash"


class GeminiClient:
    """Cliente wrapper para o SDK oficial `google-genai` focado em Saídas Estruturadas JSON."""

    def __init__(self, api_key: Optional[str] = None, modelo: Optional[str] = None):
        self.root_dir = Path(__file__).resolve().parent.parent.parent
        self.api_key = api_key or self._carregar_api_key()
        self.modelo_nome = (
            (modelo or "").strip()
            or os.getenv("GEMINI_EXTRACTOR_MODEL", "").strip()
            or DEFAULT_EXTRACTOR_MODEL
        )
        self._configurado = False
        self.client = None
        self.types = None

        if self.api_key:
            try:
                from google import genai
                from google.genai import types

                self.client = genai.Client(api_key=self.api_key)
                self.types = types
                self._configurado = True
                logger.info(f"Cliente Gemini (google-genai) configurado com sucesso (Modelo: {self.modelo_nome}).")
            except Exception as e:
                logger.warning(f"Erro ao inicializar SDK google-genai: {e}")
        else:
            logger.warning(
                "GEMINI_API_KEY não localizada em os.environ ou .env.local. "
                "Chamadas sem --allow-mock-dev abortarão explicitamente."
            )

    def _carregar_api_key(self) -> str:
        """Carrega GEMINI_API_KEY do ambiente ou do arquivo .env.local."""
        key = os.getenv("GEMINI_API_KEY", "")
        if key.strip():
            return key.strip()

        env_local = self.root_dir / ".env.local"
        if env_local.exists():
            try:
                with open(env_local, "r", encoding="utf-8") as f:
                    for line in f:
                        line = line.strip()
                        if line.startswith("GEMINI_API_KEY="):
                            parts = line.split("=", 1)
                            if len(parts) == 2 and parts[1].strip():
                                return parts[1].strip().strip('"').strip("'")
            except Exception as e:
                logger.warning(f"Erro ao ler .env.local: {e}")
        return ""

    def extrair_schema_json(
        self,
        prompt: str,
        context_text: str,
        pydantic_schema: Type[T],
        mock_fallback: Optional[Dict[str, Any]] = None,
        allow_mock_dev: bool = False,
    ) -> Dict[str, Any]:
        """
        Envia o contexto e o prompt para a Gemini API via `google-genai` forçando retorno estrito
        validado pelo schema Pydantic. Na ausência de GEMINI_API_KEY (e sem allow_mock_dev=True),
        aborta explicitamente para evitar gravação silenciosa de dados fictícios.
        """
        if not self._configurado or self.client is None or self.types is None:
            if allow_mock_dev:
                logger.warning("Modo dev explícito (--allow-mock-dev) ativo sem GEMINI_API_KEY. Retornando fixture de desenvolvimento.")
                if mock_fallback is not None:
                    instancia = pydantic_schema.model_validate(mock_fallback)
                    return instancia.model_dump()
                return pydantic_schema.model_construct().model_dump()
            raise RuntimeError("GEMINI_API_KEY ausente — extração IA abortada para evitar dados fictícios")

        prompt_usuario = (
            f"DOCUMENTO FONTE PARA EXTRAÇÃO:\n"
            f"----------------------------------------\n"
            f"{context_text}\n"
            f"----------------------------------------\n"
            f"Extraia e estruture os dados rigorosamente no schema JSON definido."
        )

        logger.info(f"Enviando requisição de extração ({len(context_text)} chars) para {self.modelo_nome}...")
        resposta = self.client.models.generate_content(
            model=self.modelo_nome,
            contents=prompt_usuario,
            config=self.types.GenerateContentConfig(
                system_instruction=prompt,
                response_mime_type="application/json",
                response_schema=pydantic_schema,
                temperature=0.0,
            ),
        )
        json_texto = (resposta.text or "").strip()
        instancia_validada = pydantic_schema.model_validate_json(json_texto)
        return instancia_validada.model_dump()
