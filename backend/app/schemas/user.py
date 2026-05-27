from pydantic import BaseModel, EmailStr


class UserRecord(BaseModel):
    id: str
    name: str
    email: EmailStr
    role: str
    avatar: str
    department: str | None = None
    is_active: bool
    last_login: str | None = None
    created_at: str | None = None


class CreateUserRequest(BaseModel):
    name: str
    email: EmailStr
    password: str
    role: str
    department: str | None = None


class UpdateUserRequest(BaseModel):
    name: str | None = None
    email: EmailStr | None = None
    role: str | None = None
    department: str | None = None
