from pydantic import BaseModel, EmailStr


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class AuthUser(BaseModel):
    id: str
    name: str
    email: EmailStr
    role: str
    avatar: str
    department: str | None = None
    is_active: bool
    last_login: str | None = None


class LoginData(BaseModel):
    token: str
    refresh_token: str
    expires_in: int
    user: AuthUser


class RefreshRequest(BaseModel):
    refresh_token: str


class RefreshData(BaseModel):
    token: str
    refresh_token: str
    expires_in: int


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str
    confirm_password: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str
    confirm_password: str
