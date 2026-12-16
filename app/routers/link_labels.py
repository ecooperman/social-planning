from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import crud, schemas
from ..deps import get_db

# Your own list of labels for the links on plans ("Info", "Tickets", ...), the choices in each link's dropdown. Private
# to you (the owner filter keeps every query to your own); a link keeps its own copy of the text. The same routes as
# the lists app's /api/link-labels.
router = APIRouter(prefix="/api/link-labels", tags=["link-labels"])

TAKEN = "A link label with that name already exists"


@router.get("", response_model=List[schemas.LinkLabel])
def list_link_labels(db: Session = Depends(get_db)):
    return crud.get_link_labels(db)


@router.post("", response_model=schemas.LinkLabel)
def create_link_label(label: schemas.LinkLabelCreate, db: Session = Depends(get_db)):
    if crud.link_label_name_taken(db, label.name):
        raise HTTPException(status_code=409, detail=TAKEN)
    return crud.create_link_label(db, label)


@router.post("/reorder", response_model=List[schemas.LinkLabel])
def reorder_link_labels(body: schemas.LinkLabelReorderRequest, db: Session = Depends(get_db)):
    return crud.reorder_link_labels(db, body.ordered_ids)


@router.patch("/{label_id}", response_model=schemas.LinkLabel)
def update_link_label(label_id: int, updates: schemas.LinkLabelUpdate, db: Session = Depends(get_db)):
    if updates.name is not None and crud.link_label_name_taken(db, updates.name, exclude_id=label_id):
        raise HTTPException(status_code=409, detail=TAKEN)
    label = crud.update_link_label(db, label_id, updates)
    if label is None:
        raise HTTPException(status_code=404, detail="Link label not found")
    return label


@router.delete("/{label_id}")
def delete_link_label(label_id: int, db: Session = Depends(get_db)):
    if not crud.delete_link_label(db, label_id):
        raise HTTPException(status_code=404, detail="Link label not found")
    return {"ok": True}
