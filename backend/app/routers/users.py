from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status

from app.core.dependencies import require_roles
from app.core.security import get_password_hash
from app.schemas.user import CreateUserRequest, UpdateUserRequest
from app.services.user_repository import user_repository

router = APIRouter()


@router.get("")
def list_users(
    page: int = 1,
    page_size: int = 20,
    search: str | None = None,
    role: str | None = None,
    is_active: bool | None = None,
    current_user: dict = Depends(require_roles("super_admin")),
):
    items = user_repository.list_all()
    if search:
        q = search.lower()
        items = [u for u in items if q in u["name"].lower() or q in u["email"].lower()]
    if role:
        items = [u for u in items if u["role"] == role]
    if is_active is not None:
        items = [u for u in items if u["is_active"] == is_active]

    public_items = [{k: v for k, v in u.items() if k != "password_hash"} for u in items]
    return {"success": True, "data": store.paginate(public_items, page, page_size)}


@router.get("/{user_id}")
def get_user(user_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    user = user_repository.get_user(user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return {"success": True, "data": {k: v for k, v in user.items() if k != "password_hash"}}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_user(payload: CreateUserRequest, current_user: dict = Depends(require_roles("super_admin"))):
    if user_repository.get_user_by_email(payload.email):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already exists")

    user = user_repository.create_user(
        {
            "id": f"usr-{str(uuid4())[:8]}",
            "name": payload.name,
            "email": str(payload.email),
            "password_hash": get_password_hash(payload.password),
            "role": payload.role,
            "department": payload.department,
            "avatar": "NU",
            "is_active": True,
            "last_login": None,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    )
    return {"success": True, "data": {k: v for k, v in user.items() if k != "password_hash"}}


@router.patch("/{user_id}")
def update_user(user_id: str, payload: UpdateUserRequest, current_user: dict = Depends(require_roles("super_admin"))):
    user = user_repository.get_user(user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    updates = payload.model_dump(exclude_unset=True)
    if "email" in updates:
        existing = user_repository.get_user_by_email(updates["email"])
        if existing and existing["id"] != user_id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already exists")
    if "name" in updates and updates["name"]:
        initials = "".join(part[0] for part in str(updates["name"]).split()[:2]).upper()
        updates["avatar"] = initials or user.get("avatar") or "NU"

    user = user_repository.update_user(user_id, updates)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return {"success": True, "data": {k: v for k, v in user.items() if k != "password_hash"}}


@router.patch("/{user_id}/toggle-active")
def toggle_active(user_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    user = user_repository.get_user(user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user = user_repository.update_user(user_id, {"is_active": not user["is_active"]})
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return {"success": True, "data": {k: v for k, v in user.items() if k != "password_hash"}}


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(user_id: str, current_user: dict = Depends(require_roles("super_admin"))):
    if user_id == current_user["id"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot delete yourself")

    if not user_repository.delete_user(user_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return None
