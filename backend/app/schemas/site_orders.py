"""Schemas para pedidos a sedes."""

from datetime import datetime

from pydantic import BaseModel, Field


# --- Sedes ---

class SiteLocationBase(BaseModel):
    name: str = Field(max_length=100)
    address: str | None = Field(None, max_length=255)

class SiteLocationCreate(SiteLocationBase):
    pass

class SiteLocationOut(SiteLocationBase):
    id: int
    is_active: bool
    model_config = {"from_attributes": True}


# --- Productos de sede ---

class SiteProductBase(BaseModel):
    name: str = Field(max_length=255)
    presentation: str | None = Field(None, max_length=150)
    default_supplier: str | None = Field(None, max_length=100)

class SiteProductCreate(SiteProductBase):
    pass

class SiteProductUpdate(BaseModel):
    name: str | None = Field(None, max_length=255)
    presentation: str | None = Field(None, max_length=150)
    default_supplier: str | None = Field(None, max_length=100)
    is_active: bool | None = None

class SiteProductOut(SiteProductBase):
    id: int
    is_active: bool
    model_config = {"from_attributes": True}


# --- Ítems del pedido ---

class SiteOrderItemCreate(BaseModel):
    site_product_id: int
    quantity: int = Field(gt=0)
    notes: str | None = Field(None, max_length=255)

class SiteOrderItemUpdate(BaseModel):
    quantity: int | None = Field(None, gt=0)
    quantity_delivered: int | None = Field(None, ge=0)
    notes: str | None = Field(None, max_length=255)

class SiteOrderItemOut(BaseModel):
    id: int
    site_product_id: int
    product_name: str
    presentation: str | None
    quantity: int
    quantity_delivered: int | None
    notes: str | None
    model_config = {"from_attributes": True}


# --- Pedidos ---

class SiteOrderCreate(BaseModel):
    site_location_id: int
    year: int
    month: int = Field(ge=1, le=12)
    notes: str | None = None
    items: list[SiteOrderItemCreate] = Field(min_length=1)

class SiteOrderOut(BaseModel):
    id: int
    order_number: str
    site_location_id: int
    location_name: str
    year: int
    month: int
    status: str
    notes: str | None
    created_by: str
    created_at: datetime
    updated_at: datetime
    sent_at: datetime | None
    delivered_at: datetime | None
    items: list[SiteOrderItemOut] = []
    model_config = {"from_attributes": True}

class SiteOrderListOut(BaseModel):
    id: int
    order_number: str
    location_name: str
    year: int
    month: int
    status: str
    item_count: int
    created_at: datetime
    model_config = {"from_attributes": True}

class SiteOrderDeliverItem(BaseModel):
    item_id: int
    quantity_delivered: int = Field(ge=0)
