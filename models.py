"""Database models for the E-commerce Admin Panel."""
import json
from datetime import datetime

from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()


class AdminUser(db.Model):
    __tablename__ = "admin_user"

    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False, default="admin")
    display_name = db.Column(db.String(120), default="Administrator")
    password_hash = db.Column(db.String(255), nullable=False)
    face_descriptor = db.Column(db.Text, nullable=True)  # JSON array of 128 floats
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

    def descriptor_list(self):
        if not self.face_descriptor:
            return None
        try:
            return json.loads(self.face_descriptor)
        except (TypeError, ValueError):
            return None


class StoreSetting(db.Model):
    __tablename__ = "store_setting"

    key = db.Column(db.String(80), primary_key=True)
    value = db.Column(db.Text, default="")


class Folder(db.Model):
    __tablename__ = "folder"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(80), unique=True, nullable=False)
    color = db.Column(db.String(9), default="#6366f1")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    products = db.relationship("Product", backref="folder", lazy="dynamic")

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "color": self.color,
            "count": self.products.count(),
        }


class Product(db.Model):
    __tablename__ = "product"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(160), nullable=False)
    slug = db.Column(db.String(180), nullable=False, index=True)
    description = db.Column(db.Text, default="")
    folder_id = db.Column(db.Integer, db.ForeignKey("folder.id"), nullable=True)
    mode = db.Column(db.String(10), nullable=False, default="unit")  # unit | gram
    status = db.Column(db.String(12), nullable=False, default="active")  # active | draft
    badges_json = db.Column(db.Text, default="[]")  # [{"label": "Hot", "color": "#ef4444"}]

    # unit mode
    sku = db.Column(db.String(60), default="")
    price = db.Column(db.Float, default=0)
    mrp = db.Column(db.Float, default=0)
    stock_qty = db.Column(db.Integer, default=0)
    low_stock_threshold = db.Column(db.Integer, default=5)
    variants_json = db.Column(db.Text, default="[]")

    # gram mode
    base_unit = db.Column(db.String(4), default="g")  # g | kg
    base_price = db.Column(db.Float, default=0)
    stock_weight_g = db.Column(db.Float, default=0)
    slabs_json = db.Column(db.Text, default="[]")

    video_path = db.Column(db.String(255), nullable=True)
    video_duration = db.Column(db.Float, nullable=True)

    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    images = db.relationship(
        "ProductImage",
        backref="product",
        cascade="all, delete-orphan",
        order_by="ProductImage.position",
    )

    # ---- helpers -------------------------------------------------------
    @staticmethod
    def _load(text):
        try:
            return json.loads(text or "[]")
        except ValueError:
            return []

    @property
    def badges(self):
        return self._load(self.badges_json)

    @property
    def variants(self):
        return self._load(self.variants_json)

    @property
    def slabs(self):
        return self._load(self.slabs_json)

    def is_low_stock(self):
        if self.mode == "gram":
            return 0 < (self.stock_weight_g or 0) <= 500
        total = self.total_units()
        return 0 < total <= (self.low_stock_threshold or 0)

    def total_units(self):
        variants = self.variants
        if variants:
            return sum(int(v.get("stock") or 0) for v in variants)
        return int(self.stock_qty or 0)

    def is_out_of_stock(self):
        if self.mode == "gram":
            return (self.stock_weight_g or 0) <= 0
        return self.total_units() <= 0

    def effective_status(self):
        if self.status == "draft":
            return "draft"
        return "out_of_stock" if self.is_out_of_stock() else "active"

    def to_dict(self):
        cover = next((i for i in self.images if i.is_cover), None) or (
            self.images[0] if self.images else None
        )
        return {
            "id": self.id,
            "name": self.name,
            "slug": self.slug,
            "description": self.description or "",
            "folder_id": self.folder_id,
            "folder_name": self.folder.name if self.folder else None,
            "mode": self.mode,
            "status": self.status,
            "effective_status": self.effective_status(),
            "badges": self.badges,
            "sku": self.sku or "",
            "price": self.price or 0,
            "mrp": self.mrp or 0,
            "stock_qty": self.stock_qty or 0,
            "total_units": self.total_units(),
            "low_stock_threshold": self.low_stock_threshold or 0,
            "variants": self.variants,
            "base_unit": self.base_unit or "g",
            "base_price": self.base_price or 0,
            "stock_weight_g": self.stock_weight_g or 0,
            "slabs": self.slabs,
            "low_stock": self.is_low_stock(),
            "images": [i.to_dict() for i in self.images],
            "cover_url": cover.url if cover else None,
            "video_url": ("/static/uploads/videos/" + self.video_path) if self.video_path else None,
            "video_duration": self.video_duration,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class ProductImage(db.Model):
    __tablename__ = "product_image"

    id = db.Column(db.Integer, primary_key=True)
    product_id = db.Column(db.Integer, db.ForeignKey("product.id"), nullable=False)
    filename = db.Column(db.String(255), nullable=False)
    position = db.Column(db.Integer, default=0)
    is_cover = db.Column(db.Boolean, default=False)

    @property
    def url(self):
        return "/static/uploads/images/" + self.filename

    def to_dict(self):
        return {
            "id": self.id,
            "url": self.url,
            "position": self.position,
            "is_cover": bool(self.is_cover),
        }
