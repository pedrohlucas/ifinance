from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv


@dataclass(frozen=True)
class Settings:
    client_id: str
    client_secret: str
    item_ids: list[str] = field(default_factory=list)
    base_url: str = "https://api.pluggy.ai"
    db_path: Path = Path("data/ifinance.db")

    @classmethod
    def from_env(cls) -> "Settings":
        load_dotenv()
        client_id = os.getenv("PLUGGY_CLIENT_ID", "").strip()
        client_secret = os.getenv("PLUGGY_CLIENT_SECRET", "").strip()
        if not client_id or not client_secret:
            raise SystemExit(
                "Defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env (veja .env.example)."
            )
        items = [i.strip() for i in os.getenv("PLUGGY_ITEM_IDS", "").split(",") if i.strip()]
        return cls(
            client_id=client_id,
            client_secret=client_secret,
            item_ids=items,
            base_url=os.getenv("PLUGGY_BASE_URL", "https://api.pluggy.ai").rstrip("/"),
            db_path=Path(os.getenv("IFINANCE_DB", "data/ifinance.db")),
        )
