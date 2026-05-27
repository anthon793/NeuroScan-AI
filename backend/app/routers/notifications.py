from fastapi import APIRouter, Depends, HTTPException, status

from app.core.dependencies import get_current_user
from app.services.store import store

router = APIRouter()


@router.get("")
def list_notifications(unread_only: bool = False, page: int = 1, page_size: int = 20, current_user: dict = Depends(get_current_user)):
    items = store.notifications
    if unread_only:
        items = [n for n in items if not n["read"]]
    return {"success": True, "data": store.paginate(items, page, page_size)}


@router.get("/unread-count")
def unread_count(current_user: dict = Depends(get_current_user)):
    count = len([n for n in store.notifications if not n["read"]])
    return {"success": True, "data": {"count": count}}


@router.patch("/{notification_id}/read")
def mark_read(notification_id: str, current_user: dict = Depends(get_current_user)):
    notif = next((n for n in store.notifications if n["id"] == notification_id), None)
    if not notif:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    notif["read"] = True
    return {"success": True, "message": "Marked as read", "data": None}


@router.patch("/read-all")
def mark_all_read(current_user: dict = Depends(get_current_user)):
    for notif in store.notifications:
        notif["read"] = True
    return {"success": True, "message": "All marked as read", "data": None}


@router.delete("/{notification_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_notification(notification_id: str, current_user: dict = Depends(get_current_user)):
    idx = next((i for i, n in enumerate(store.notifications) if n["id"] == notification_id), None)
    if idx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    store.notifications.pop(idx)
    return None
