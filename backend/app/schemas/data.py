from pydantic import BaseModel


class AboutRead(BaseModel):
    version: str
    # Where the data lives: the database name and server, never the password.
    database: str
