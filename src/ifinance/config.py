from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

@dataclass(frozen=True)
class Settings:
    client_id: str = ""
    client_secret: str = ""
    item_ids: list[str] = field(default_factory=list)
    base_url: str = "https://api.pluggy.ai"
    db_path: Path = Path("data/ifinance.db")

    @property
    def has_credentials(self) -> bool:
        return bool(self.client_id and self.client_secret)

    @classmethod
    def from_env(cls, require_credentials: bool = True) -> "Settings":
        load_dotenv()
        s = cls(
            client_id=os.getenv("PLUGGY_CLIENT_ID", "").strip(),
            client_secret=os.getenv("PLUGGY_CLIENT_SECRET", "").strip(),
            item_ids=[i.strip() for i in os.getenv("PLUGGY_ITEM_IDS", "").split(",") if i.strip()],
            base_url=os.getenv("PLUGGY_BASE_URL", "https://api.pluggy.ai").rstrip("/"),
            db_path=Path(os.getenv("IFINANCE_DB", "data/ifinance.db")),
        )
        if require_credentials and not s.has_credentials:
            raise SystemExit(
                "Defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env (veja .env.example)."
            )
        return s
