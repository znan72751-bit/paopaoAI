"""资料库接口：用户带进对话的文本文件。

为什么只做文本：二进制文件读进来只会是一堆乱码，要正确处理需要类型嗅探、
缩略图、预览器一整套东西，那是另一个量级的功能。这一版先把
「把一份文本存下来、以后还能用」这件事做扎实。
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..core import PaopaoAI
from .schemas import LibraryFileCreate

router = APIRouter(prefix="/api/library", tags=["library"])

# 与前端加号菜单里的上限保持一致：整段塞进 prompt 会消耗大量额度
MAX_BYTES = 256 * 1024


def _core(request: Request) -> PaopaoAI:
    return request.app.state.core


def _store(request: Request):
    return _core(request).store


@router.get("", summary="资料库列表")
async def list_files(request: Request) -> dict:
    return {"files": _store(request).list_files(), "max_bytes": MAX_BYTES}


@router.post("", status_code=201, summary="存入一个文本文件")
async def add_file(payload: LibraryFileCreate, request: Request) -> dict:
    name = (payload.name or "").strip() or "未命名.txt"
    content = payload.content or ""
    size = len(content.encode("utf-8"))
    if size > MAX_BYTES:
        raise HTTPException(
            status_code=413,
            detail=(
                f"「{name}」有 {size // 1024} KB，超过 {MAX_BYTES // 1024} KB 上限。"
                "整段塞进对话会消耗大量额度，建议先截取需要的部分。"
            ),
        )
    return _store(request).add_file(name=name, content=content)


@router.get("/{file_id}", summary="读取文件正文")
async def get_file(file_id: str, request: Request) -> dict:
    found = _store(request).get_file(file_id)
    if found is None:
        raise HTTPException(status_code=404, detail="文件不存在")
    return found


@router.delete("/{file_id}", summary="删除文件")
async def delete_file(file_id: str, request: Request) -> dict:
    if not _store(request).delete_file(file_id):
        raise HTTPException(status_code=404, detail="文件不存在")
    return {"deleted": True}
