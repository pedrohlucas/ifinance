"""Cliente mínimo da API Pluggy (https://docs.pluggy.ai)."""
from __future__ import annotations

import time
from collections.abc import Iterator
from datetime import date
from typing import Any
from urllib.parse import parse_qsl, urlsplit

import httpx

API_KEY_TTL_SECONDS = 2 * 60 * 60  # a apiKey da Pluggy vale 2h
API_KEY_REFRESH_MARGIN = 5 * 60


class PluggyError(RuntimeError):
    pass


class PluggyClient:
    def __init__(
        self,
        client_id: str,
        client_secret: str,
        base_url: str = "https://api.pluggy.ai",
        transport: httpx.BaseTransport | None = None,
        timeout: float = 30.0,
    ) -> None:
        self._client_id = client_id
        self._client_secret = client_secret
        self._http = httpx.Client(base_url=base_url, timeout=timeout, transport=transport)
        self._api_key: str | None = None
        self._api_key_expires_at = 0.0

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "PluggyClient":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # --- auth -----------------------------------------------------------
    def _authenticate(self) -> str:
        resp = self._http.post(
            "/auth", json={"clientId": self._client_id, "clientSecret": self._client_secret}
        )
        self._raise_for_status(resp)
        self._api_key = resp.json()["apiKey"]
        self._api_key_expires_at = time.time() + API_KEY_TTL_SECONDS - API_KEY_REFRESH_MARGIN
        return self._api_key

    def _key(self) -> str:
        if not self._api_key or time.time() >= self._api_key_expires_at:
            return self._authenticate()
        return self._api_key

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        for attempt in range(2):
            resp = self._http.request(method, path, headers={"X-API-KEY": self._key()}, **kwargs)
            if resp.status_code in (401, 403) and attempt == 0:
                self._api_key = None  # chave expirada/revogada: reautentica uma vez
                continue
            self._raise_for_status(resp)
            return resp.json() if resp.content else None
        raise AssertionError("unreachable")

    @staticmethod
    def _raise_for_status(resp: httpx.Response) -> None:
        if resp.is_error:
            raise PluggyError(f"{resp.request.method} {resp.request.url.path} -> {resp.status_code}: {resp.text}")

    # --- endpoints ------------------------------------------------------
    def create_connect_token(self, item_id: str | None = None) -> str:
        body = {"itemId": item_id} if item_id else {}
        return self._request("POST", "/connect_token", json=body)["accessToken"]

    def get_item(self, item_id: str) -> dict[str, Any]:
        return self._request("GET", f"/items/{item_id}")

    def refresh_item(self, item_id: str) -> dict[str, Any]:
        """Pede para a Pluggy buscar dados novos no banco (assíncrono)."""
        return self._request("PATCH", f"/items/{item_id}", json={})

    def list_accounts(self, item_id: str) -> list[dict[str, Any]]:
        return self._request("GET", "/accounts", params={"itemId": item_id})["results"]

    def list_investments(self, item_id: str) -> list[dict[str, Any]]:
        return list(self._paginate("/investments", {"itemId": item_id}))

    def list_transactions(
        self,
        account_id: str,
        date_from: date | None = None,
        date_to: date | None = None,
    ) -> Iterator[dict[str, Any]]:
        """GET /v2/transactions (paginação por cursor: a resposta traz `next` com o `after`)."""
        params: dict[str, Any] = {"accountId": account_id}
        if date_from:
            params["dateFrom"] = date_from.isoformat()
        if date_to:
            params["dateTo"] = date_to.isoformat()
        while True:
            data = self._request("GET", "/v2/transactions", params=params)
            yield from data.get("results", [])
            nxt = data.get("next")
            if not nxt:
                return
            after = dict(parse_qsl(urlsplit(nxt).query)).get("after")
            if not after or after == params.get("after"):
                return
            params = {**params, "after": after}

    def list_categories(self) -> list[dict[str, Any]]:
        return self._request("GET", "/categories")["results"]

    def _paginate(self, path: str, params: dict[str, Any]) -> Iterator[dict[str, Any]]:
        page = 1
        while True:
            data = self._request("GET", path, params={**params, "page": page})
            yield from data.get("results", [])
            total_pages = data.get("totalPages", 1) or 1
            if page >= total_pages:
                return
            page += 1
