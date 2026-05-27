from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.dependencies import get_current_user
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    get_password_hash,
    verify_password,
)
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    RefreshRequest,
    ResetPasswordRequest,
)
from app.services.store import store
from app.services.user_repository import user_repository

router = APIRouter()


@router.post("/login", status_code=status.HTTP_201_CREATED)
def login(payload: LoginRequest):
    user = user_repository.get_user_by_email(payload.email)
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if not user["is_active"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account deactivated")

    user = user_repository.update_user(
        user["id"],
        {"last_login": datetime.now(timezone.utc).isoformat()},
    ) or user
    token = create_access_token(user["id"])
    refresh = create_refresh_token(user["id"])
    store.refresh_tokens.add(refresh)

    public_user = {k: v for k, v in user.items() if k != "password_hash"}
    return {
        "success": True,
        "data": {
            "token": token,
            "refresh_token": refresh,
            "expires_in": 3600,
            "user": public_user,
        },
    }


@router.post("/logout")
def logout(current_user: dict = Depends(get_current_user)):
    return {"success": True, "message": "Logged out successfully", "data": None}


@router.get("/me")
def me(current_user: dict = Depends(get_current_user)):
    return {"success": True, "data": {k: v for k, v in current_user.items() if k != "password_hash"}}


@router.post("/refresh")
def refresh(payload: RefreshRequest):
    if payload.refresh_token not in store.refresh_tokens:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")

    token_data = decode_token(payload.refresh_token)
    if token_data.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token type")

    user_id = token_data.get("sub")
    new_access = create_access_token(user_id)
    new_refresh = create_refresh_token(user_id)

    store.refresh_tokens.discard(payload.refresh_token)
    store.refresh_tokens.add(new_refresh)

    return {
        "success": True,
        "data": {
            "token": new_access,
            "refresh_token": new_refresh,
            "expires_in": 3600,
        },
    }


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest):
    return {"success": True, "message": "Reset link sent if email exists", "data": None}


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest):
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    return {"success": True, "message": "Password reset successful", "data": None}


@router.post("/change-password")
def change_password(payload: ChangePasswordRequest, current_user: dict = Depends(get_current_user)):
    if not verify_password(payload.current_password, current_user["password_hash"]):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect")
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")

    user_repository.update_user(
        current_user["id"],
        {"password_hash": get_password_hash(payload.new_password)},
    )
    return {"success": True, "message": "Password changed successfully", "data": None}
