from pydantic import BaseModel


class NotificationRecord(BaseModel):
    id: str
    title: str
    message: str
    time: str
    read: bool
    type: str


class UnreadCount(BaseModel):
    count: int
