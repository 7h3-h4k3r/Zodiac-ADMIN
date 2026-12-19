"""E-commerce Admin Panel - Flask backend.

Run with:  python app.py
"""
import json
import math
import os
import re
import secrets
import struct
import time
import uuid
from functools import wraps

from flask import (
    Flask,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from sqlalchemy import func
from werkzeug.exceptions import HTTPException, RequestEntityTooLarge
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from models import AdminUser, Folder, Product, ProductImage, StoreSetting, db

BASE_DIR = os.path.abspath(os.path.dirname(__file__))
UPLOAD_ROOT = os.path.join(BASE_DIR, "static", "uploads")
IMAGE_DIR = os.path.join(UPLOAD_ROOT, "images")
VIDEO_DIR = os.path.join(UPLOAD_ROOT, "videos")
INSTANCE_DIR = os.path.join(BASE_DIR, "instance")

MAX_IMAGES = 5
MAX_VIDEO_SECONDS = 20
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB per image
MAX_VIDEO_BYTES = 30 * 1024 * 1024  # 30 MB per video
FACE_MATCH_THRESHOLD = 0.5  # Euclidean distance; lower = stricter

IMAGE_MIMES = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
VIDEO_MIMES = {"video/mp4": ".mp4", "video/webm": ".webm"}

PRESET_BADGES = {
    "Hot": "#ef4444",
    "Limited Edition": "#8b5cf6",
    "New Arrival": "#0ea5e9",
    "Best Seller": "#f59e0b",
    "Organic": "#22c55e",
    "Sale": "#ec4899",
}


# --------------------------------------------------------------------------
# App factory-ish setup
# --------------------------------------------------------------------------
def _load_secret_key():
    env_key = os.environ.get("SECRET_KEY")
    if env_key:
        return env_key
    os.makedirs(INSTANCE_DIR, exist_ok=True)
    key_path = os.path.join(INSTANCE_DIR, "secret.key")
    if os.path.exists(key_path):
        with open(key_path, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    key = secrets.token_hex(32)
    with open(key_path, "w", encoding="utf-8") as fh:
        fh.write(key)
    try:
        os.chmod(key_path, 0o600)
    except OSError:
        pass
    return key


def create_app(db_uri=None):
    app = Flask(__name__)
    os.makedirs(INSTANCE_DIR, exist_ok=True)
    app.config.update(
        SECRET_KEY=_load_secret_key(),
        SQLALCHEMY_DATABASE_URI=db_uri
        or "sqlite:///" + os.path.join(INSTANCE_DIR, "shop.db"),
        SQLALCHEMY_TRACK_MODIFICATIONS=False,
        MAX_CONTENT_LENGTH=MAX_VIDEO_BYTES + MAX_IMAGES * MAX_IMAGE_BYTES + 2 * 1024 * 1024,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE") == "1",
        PERMANENT_SESSION_LIFETIME=60 * 60 * 12,
    )
    os.makedirs(IMAGE_DIR, exist_ok=True)
    os.makedirs(VIDEO_DIR, exist_ok=True)
    db.init_app(app)
    with app.app_context():
        db.create_all()
    register_routes(app)

    @app.cli.command("init-db")
    def init_db_command():
        """Create all database tables."""
        db.create_all()
        print("Database initialised.")

    return app


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
def api_error(message, status=400, **extra):
    payload = {"ok": False, "error": message}
    payload.update(extra)
    return jsonify(payload), status


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("admin_id"):
            if request.path.startswith("/api/"):
                return api_error("Unauthorized", 401)
            return redirect(url_for("login_page"))
        return view(*args, **kwargs)

    return wrapped


_failed_logins = {}  # ip -> (count, first_ts)


def _throttled():
    ip = request.remote_addr or "unknown"
    count, first = _failed_logins.get(ip, (0, time.time()))
    if time.time() - first > 120:
        _failed_logins.pop(ip, None)
        return False
    return count >= 8


def _record_failure():
    ip = request.remote_addr or "unknown"
    count, first = _failed_logins.get(ip, (0, time.time()))
    if time.time() - first > 120:
        count, first = 0, time.time()
    _failed_logins[ip] = (count + 1, first)


def _clear_failures():
    _failed_logins.pop(request.remote_addr or "unknown", None)


def slugify(text):
    text = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").strip().lower()).strip("-")
    return text or "product"


def unique_slug(base, exclude_id=None):
    base = slugify(base)
    slug, n = base, 2
    while True:
        q = Product.query.filter(func.lower(Product.slug) == slug.lower())
        if exclude_id:
            q = q.filter(Product.id != exclude_id)
        if not q.first():
            return slug
        slug = "%s-%d" % (base, n)
        n += 1


def to_float(value, default=0.0):
    try:
        number = float(value)
        if math.isnan(number) or math.isinf(number):
            return default
        return max(number, 0.0)
    except (TypeError, ValueError):
        return default


def to_int(value, default=0):
    try:
        return max(int(float(value)), 0)
    except (TypeError, ValueError):
        return default


def parse_json_list(raw, field):
    if raw in (None, ""):
        return []
    try:
        data = json.loads(raw)
    except ValueError:
        raise ValueError("Invalid JSON for %s" % field)
    if not isinstance(data, list):
        raise ValueError("%s must be a list" % field)
    return data


def clean_color(value, default="#6366f1"):
    if isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value.strip()):
        return value.strip()
    return default


def clean_badges(items):
    out, seen = [], set()
    for b in items[:12]:
        if isinstance(b, str):
            b = {"label": b}
        if not isinstance(b, dict):
            continue
        label = str(b.get("label", "")).strip()[:24]
        if not label or label.lower() in seen:
            continue
        seen.add(label.lower())
        out.append({"label": label, "color": clean_color(b.get("color"), PRESET_BADGES.get(label, "#6366f1"))})
    return out


def clean_variants(items):
    out = []
    for v in items[:60]:
        if not isinstance(v, dict):
            continue
        out.append(
            {
                "size": str(v.get("size", "")).strip()[:20],
                "color": clean_color(v.get("color"), "#111827"),
                "color_name": str(v.get("color_name", "")).strip()[:30],
                "sku": str(v.get("sku", "")).strip()[:60],
                "price": to_float(v.get("price"), 0) if v.get("price") not in (None, "") else None,
                "stock": to_int(v.get("stock"), 0),
            }
        )
    return out


def clean_slabs(items):
    out, seen = [], set()
    for s in items[:20]:
        if not isinstance(s, dict):
            continue
        grams = to_float(s.get("grams"), 0)
        price = to_float(s.get("price"), 0)
        if grams <= 0 or grams in seen:
            continue
        seen.add(grams)
        out.append({"grams": grams, "price": price})
    out.sort(key=lambda s: s["grams"])
    return out


# ---- upload validation ----------------------------------------------------
def sniff_image(head):
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def sniff_video(head):
    if head[4:8] == b"ftyp":
        return "video/mp4"
    if head.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    return None


def file_size(storage):
    storage.stream.seek(0, os.SEEK_END)
    size = storage.stream.tell()
    storage.stream.seek(0)
    return size


def validate_image(storage):
    if not storage or not storage.filename:
        raise ValueError("Empty image upload")
    if (storage.mimetype or "").lower() not in IMAGE_MIMES:
        raise ValueError("Only JPG, PNG or WEBP images are allowed")
    head = storage.stream.read(16)
    storage.stream.seek(0)
    real = sniff_image(head)
    if not real:
        raise ValueError("%s is not a valid image" % secure_filename(storage.filename))
    if file_size(storage) > MAX_IMAGE_BYTES:
        raise ValueError("Image too large (max %d MB)" % (MAX_IMAGE_BYTES // (1024 * 1024)))
    return IMAGE_MIMES[real]


def mp4_duration(storage):
    """Best-effort read of the duration (seconds) from an MP4 'mvhd' box."""
    data = storage.stream.read()
    storage.stream.seek(0)
    idx = data.find(b"mvhd")
    if idx < 0:
        return None
    try:
        version = data[idx + 4]
        if version == 1:
            timescale, duration = struct.unpack(">IQ", data[idx + 24 : idx + 36])
        else:
            timescale, duration = struct.unpack(">II", data[idx + 16 : idx + 24])
        if timescale:
            return duration / float(timescale)
    except (struct.error, IndexError):
        return None
    return None


def validate_video(storage, claimed_duration):
    if (storage.mimetype or "").lower() not in VIDEO_MIMES:
        raise ValueError("Only MP4 or WEBM videos are allowed")
    head = storage.stream.read(16)
    storage.stream.seek(0)
    real = sniff_video(head)
    if not real:
        raise ValueError("Uploaded file is not a valid MP4/WEBM video")
    if file_size(storage) > MAX_VIDEO_BYTES:
        raise ValueError("Video too large (max %d MB)" % (MAX_VIDEO_BYTES // (1024 * 1024)))
    duration = None
    if real == "video/mp4":
        duration = mp4_duration(storage)
    if duration is None:
        duration = claimed_duration
    if duration is not None and duration > MAX_VIDEO_SECONDS + 0.5:
        raise ValueError("Video is %.1fs - the maximum is %ds" % (duration, MAX_VIDEO_SECONDS))
    return VIDEO_MIMES[real], duration


def save_upload(storage, directory, ext):
    name = "%s%s" % (uuid.uuid4().hex, ext)
    storage.save(os.path.join(directory, name))
    return name


def remove_file(directory, name):
    if not name:
        return
    path = os.path.join(directory, os.path.basename(name))
    try:
        os.remove(path)
    except OSError:
        pass


# --------------------------------------------------------------------------
# Product form handling
# --------------------------------------------------------------------------
def read_product_fields(form, product=None):
    """Parse + validate scalar/JSON fields. Returns dict of column values."""
    name = (form.get("name") or "").strip()
    if not name:
        raise ValueError("Product name is required")
    if len(name) > 160:
        raise ValueError("Product name is too long")

    mode = form.get("mode", "unit")
    if mode not in ("unit", "gram"):
        raise ValueError("Invalid sales mode")
    status = form.get("status", "active")
    if status not in ("active", "draft"):
        raise ValueError("Invalid status")

    folder_id = form.get("folder_id") or None
    if folder_id:
        folder_id = to_int(folder_id, 0) or None
        if folder_id and not db.session.get(Folder, folder_id):
            raise ValueError("Selected folder no longer exists")

    slug_in = (form.get("slug") or "").strip()
    fields = {
        "name": name,
        "slug": unique_slug(slug_in or name, product.id if product else None),
        "description": (form.get("description") or "")[:5000],
        "folder_id": folder_id,
        "mode": mode,
        "status": status,
        "badges_json": json.dumps(clean_badges(parse_json_list(form.get("badges"), "badges"))),
        "sku": (form.get("sku") or "").strip()[:60],
        "price": to_float(form.get("price")),
        "mrp": to_float(form.get("mrp")),
        "stock_qty": to_int(form.get("stock_qty")),
        "low_stock_threshold": to_int(form.get("low_stock_threshold"), 5),
        "variants_json": json.dumps(clean_variants(parse_json_list(form.get("variants"), "variants"))),
        "base_unit": "kg" if form.get("base_unit") == "kg" else "g",
        "base_price": to_float(form.get("base_price")),
        "stock_weight_g": to_float(form.get("stock_weight_g")),
        "slabs_json": json.dumps(clean_slabs(parse_json_list(form.get("slabs"), "slabs"))),
    }
    if mode == "unit" and fields["price"] <= 0:
        raise ValueError("Price per unit must be greater than 0")
    if mode == "unit" and fields["mrp"] and fields["mrp"] < fields["price"]:
        raise ValueError("MRP cannot be lower than the selling price")
    if mode == "gram" and fields["base_price"] <= 0:
        raise ValueError("Base price must be greater than 0")
    return fields


def apply_media(product, form, files):
    """Apply image manifest + video changes. Returns list of files to delete after commit."""
    to_delete_images, to_delete_video = [], None
    new_files = [f for f in files.getlist("new_images") if f and f.filename]
    try:
        manifest = parse_json_list(form.get("images_manifest"), "images_manifest")
    except ValueError as exc:
        raise ValueError(str(exc))

    if "images_manifest" not in form and new_files:
        manifest = [{"new": i} for i in range(len(new_files))]

    if len(manifest) > MAX_IMAGES:
        raise ValueError("Max %d images reached" % MAX_IMAGES)

    existing = {img.id: img for img in product.images}
    kept_ids, plan = set(), []
    for entry in manifest:
        if not isinstance(entry, dict):
            continue
        if "id" in entry:
            img_id = to_int(entry["id"], 0)
            if img_id in existing and img_id not in kept_ids:
                kept_ids.add(img_id)
                plan.append(("existing", existing[img_id]))
        elif "new" in entry:
            idx = to_int(entry["new"], -1) if entry["new"] is not None else -1
            if 0 <= idx < len(new_files):
                plan.append(("new", new_files[idx]))
    if len(plan) > MAX_IMAGES:
        raise ValueError("Max %d images reached" % MAX_IMAGES)

    # validate all new files before touching disk
    exts = {}
    for kind, obj in plan:
        if kind == "new":
            exts[id(obj)] = validate_image(obj)

    saved_names = []
    try:
        cover_index = to_int(form.get("cover_index"), 0)
        if cover_index >= len(plan):
            cover_index = 0
        for img_id, img in existing.items():
            if img_id not in kept_ids:
                to_delete_images.append(img.filename)
                product.images.remove(img)
        ordered = []
        for pos, (kind, obj) in enumerate(plan):
            if kind == "existing":
                img = obj
            else:
                name = save_upload(obj, IMAGE_DIR, exts[id(obj)])
                saved_names.append(name)
                img = ProductImage(filename=name)
                product.images.append(img)
            img.position = pos
            img.is_cover = pos == cover_index
            ordered.append(img)

        # video
        video = files.get("video")
        if form.get("remove_video") == "1" and product.video_path:
            to_delete_video = product.video_path
            product.video_path = None
            product.video_duration = None
        if video and video.filename:
            claimed = form.get("video_duration")
            claimed = to_float(claimed, 0) if claimed not in (None, "") else None
            ext, duration = validate_video(video, claimed)
            name = save_upload(video, VIDEO_DIR, ext)
            saved_names.append(("video", name))
            if product.video_path:
                to_delete_video = product.video_path
            product.video_path = name
            product.video_duration = duration
    except Exception:
        for n in saved_names:
            if isinstance(n, tuple):
                remove_file(VIDEO_DIR, n[1])
            else:
                remove_file(IMAGE_DIR, n)
        raise
    return to_delete_images, to_delete_video, saved_names


def cleanup_saved(saved_names):
    for n in saved_names:
        if isinstance(n, tuple):
            remove_file(VIDEO_DIR, n[1])
        else:
            remove_file(IMAGE_DIR, n)


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------
def register_routes(app):
    # ----------------------------------------------------------- pages
    @app.route("/login")
    def login_page():
        if session.get("admin_id"):
            return redirect(url_for("index"))
        return render_template("login.html")

    @app.route("/")
    @login_required
    def index():
        admin = db.session.get(AdminUser, session["admin_id"])
        return render_template(
            "index.html",
            admin_name=admin.display_name if admin else "Admin",
            preset_badges=PRESET_BADGES,
        )

    # ----------------------------------------------------------- auth
    @app.get("/api/auth/status")
    def auth_status():
        admin = AdminUser.query.first()
        return jsonify(
            {
                "ok": True,
                "has_admin": bool(admin),
                "has_face": bool(admin and admin.face_descriptor),
                "logged_in": bool(session.get("admin_id")),
                "threshold": FACE_MATCH_THRESHOLD,
            }
        )

    def _descriptor_from(payload):
        desc = payload.get("descriptor")
        if (
            not isinstance(desc, list)
            or len(desc) != 128
            or not all(isinstance(x, (int, float)) and math.isfinite(x) for x in desc)
        ):
            raise ValueError("A valid 128-dimension face descriptor is required")
        return [float(x) for x in desc]

    @app.post("/api/auth/register-face")
    def register_face():
        payload = request.get_json(silent=True) or {}
        admin = AdminUser.query.first()
        try:
            descriptor = _descriptor_from(payload)
        except ValueError as exc:
            return api_error(str(exc))

        if admin is None:  # first-time setup
            password = str(payload.get("password", ""))
            if len(password) < 4:
                return api_error("Backup password/PIN must be at least 4 characters")
            admin = AdminUser(
                username="admin",
                display_name=(str(payload.get("display_name", "")).strip()[:120] or "Administrator"),
                password_hash=generate_password_hash(password),
                face_descriptor=json.dumps(descriptor),
            )
            db.session.add(admin)
            db.session.commit()
            session.clear()
            session["admin_id"] = admin.id
            session.permanent = True
            return jsonify({"ok": True, "message": "Face enrolled. Welcome!"})

        if session.get("admin_id") != admin.id:
            return api_error("Log in first to re-enroll your face", 401)
        admin.face_descriptor = json.dumps(descriptor)
        db.session.commit()
        return jsonify({"ok": True, "message": "Face re-enrolled"})

    @app.post("/api/auth/login-face")
    def login_face():
        if _throttled():
            return api_error("Too many attempts. Wait a minute and retry.", 429)
        payload = request.get_json(silent=True) or {}
        admin = AdminUser.query.first()
        if not admin or not admin.face_descriptor:
            return api_error("No face enrolled yet", 404)
        try:
            live = _descriptor_from(payload)
        except ValueError as exc:
            return api_error(str(exc))
        stored = admin.descriptor_list()
        if not stored or len(stored) != 128:
            return api_error("Stored face data is invalid; use the fallback password", 409)
        distance = math.sqrt(sum((a - b) ** 2 for a, b in zip(live, stored)))
        if distance > FACE_MATCH_THRESHOLD:
            _record_failure()
            return api_error("No match", 401, distance=round(distance, 4))
        _clear_failures()
        session.clear()
        session["admin_id"] = admin.id
        session.permanent = True
        return jsonify({"ok": True, "distance": round(distance, 4)})

    @app.post("/api/auth/login-password")
    def login_password():
        if _throttled():
            return api_error("Too many attempts. Wait a minute and retry.", 429)
        payload = request.get_json(silent=True) or {}
        admin = AdminUser.query.first()
        if not admin or not check_password_hash(admin.password_hash, str(payload.get("password", ""))):
            _record_failure()
            return api_error("Incorrect password", 401)
        _clear_failures()
        session.clear()
        session["admin_id"] = admin.id
        session.permanent = True
        return jsonify({"ok": True})

    @app.post("/api/auth/logout")
    def logout():
        session.clear()
        return jsonify({"ok": True})

    @app.post("/api/auth/change-password")
    @login_required
    def change_password():
        payload = request.get_json(silent=True) or {}
        admin = db.session.get(AdminUser, session["admin_id"])
        if not check_password_hash(admin.password_hash, str(payload.get("current", ""))):
            return api_error("Current password is incorrect", 403)
        new = str(payload.get("new", ""))
        if len(new) < 4:
            return api_error("New password must be at least 4 characters")
        admin.password_hash = generate_password_hash(new)
        db.session.commit()
        return jsonify({"ok": True})

    # ----------------------------------------------------------- settings
    SETTING_KEYS = ("store_name", "store_email", "store_phone", "store_address")

    @app.get("/api/settings")
    @login_required
    def get_settings():
        rows = {s.key: s.value for s in StoreSetting.query.all()}
        admin = db.session.get(AdminUser, session["admin_id"])
        data = {k: rows.get(k, "") for k in SETTING_KEYS}
        data["display_name"] = admin.display_name
        data["has_face"] = bool(admin.face_descriptor)
        return jsonify({"ok": True, "settings": data})

    @app.put("/api/settings")
    @login_required
    def put_settings():
        payload = request.get_json(silent=True) or {}
        for key in SETTING_KEYS:
            if key in payload:
                row = db.session.get(StoreSetting, key) or StoreSetting(key=key)
                row.value = str(payload[key]).strip()[:300]
                db.session.add(row)
        if "display_name" in payload:
            admin = db.session.get(AdminUser, session["admin_id"])
            admin.display_name = str(payload["display_name"]).strip()[:120] or admin.display_name
        db.session.commit()
        return jsonify({"ok": True})

    # ----------------------------------------------------------- stats
    @app.get("/api/stats")
    @login_required
    def stats():
        products = Product.query.all()
        return jsonify(
            {
                "ok": True,
                "total_products": len(products),
                "active_folders": Folder.query.count(),
                "unit_items": sum(1 for p in products if p.mode == "unit"),
                "gram_items": sum(1 for p in products if p.mode == "gram"),
                "low_stock": sum(1 for p in products if p.is_low_stock() or (p.status == "active" and p.is_out_of_stock())),
                "active": sum(1 for p in products if p.effective_status() == "active"),
                "draft": sum(1 for p in products if p.status == "draft"),
            }
        )

    # ----------------------------------------------------------- folders
    @app.get("/api/folders")
    @login_required
    def list_folders():
        folders = Folder.query.order_by(func.lower(Folder.name)).all()
        uncategorised = Product.query.filter(Product.folder_id.is_(None)).count()
        return jsonify({"ok": True, "folders": [f.to_dict() for f in folders], "uncategorised": uncategorised})

    def _folder_name(payload, exclude_id=None):
        name = str(payload.get("name", "")).strip()
        if not name:
            raise ValueError("Folder name is required")
        if len(name) > 80:
            raise ValueError("Folder name is too long")
        q = Folder.query.filter(func.lower(Folder.name) == name.lower())
        if exclude_id:
            q = q.filter(Folder.id != exclude_id)
        if q.first():
            raise ValueError('A folder named "%s" already exists' % name)
        return name

    @app.post("/api/folders")
    @login_required
    def create_folder():
        payload = request.get_json(silent=True) or {}
        try:
            name = _folder_name(payload)
        except ValueError as exc:
            return api_error(str(exc))
        folder = Folder(name=name, color=clean_color(payload.get("color"), "#6366f1"))
        db.session.add(folder)
        db.session.commit()
        return jsonify({"ok": True, "folder": folder.to_dict()}), 201

    @app.put("/api/folders/<int:folder_id>")
    @login_required
    def rename_folder(folder_id):
        folder = db.session.get(Folder, folder_id)
        if not folder:
            return api_error("Folder not found", 404)
        payload = request.get_json(silent=True) or {}
        try:
            folder.name = _folder_name(payload, folder_id)
        except ValueError as exc:
            return api_error(str(exc))
        if payload.get("color"):
            folder.color = clean_color(payload["color"], folder.color)
        db.session.commit()
        return jsonify({"ok": True, "folder": folder.to_dict()})

    @app.delete("/api/folders/<int:folder_id>")
    @login_required
    def delete_folder(folder_id):
        folder = db.session.get(Folder, folder_id)
        if not folder:
            return api_error("Folder not found", 404)
        moved = Product.query.filter_by(folder_id=folder_id).update({"folder_id": None})
        db.session.delete(folder)
        db.session.commit()
        return jsonify({"ok": True, "moved": moved})

    # ----------------------------------------------------------- products
    @app.get("/api/products")
    @login_required
    def list_products():
        q = Product.query
        folder_id = request.args.get("folder_id", "")
        if folder_id == "none":
            q = q.filter(Product.folder_id.is_(None))
        elif folder_id.isdigit():
            q = q.filter(Product.folder_id == int(folder_id))
        mode = request.args.get("mode")
        if mode in ("unit", "gram"):
            q = q.filter(Product.mode == mode)
        term = (request.args.get("q") or "").strip().lower()
        if term:
            like = "%" + term.replace("%", "") + "%"
            q = q.filter(
                db.or_(
                    func.lower(Product.name).like(like),
                    func.lower(Product.sku).like(like),
                    func.lower(Product.slug).like(like),
                    func.lower(Product.description).like(like),
                )
            )
        products = q.all()

        badge = (request.args.get("badge") or "").strip().lower()
        if badge:
            products = [p for p in products if any(b["label"].lower() == badge for b in p.badges)]
        status = request.args.get("status")
        if status == "low_stock":
            products = [p for p in products if p.is_low_stock() or (p.status == "active" and p.is_out_of_stock())]
        elif status in ("active", "draft", "out_of_stock"):
            products = [p for p in products if p.effective_status() == status]

        def price_of(p):
            return p.price if p.mode == "unit" else p.base_price

        sort = request.args.get("sort", "newest")
        sorters = {
            "newest": (lambda p: p.created_at or 0, True),
            "oldest": (lambda p: p.created_at or 0, False),
            "name_asc": (lambda p: p.name.lower(), False),
            "name_desc": (lambda p: p.name.lower(), True),
            "price_asc": (price_of, False),
            "price_desc": (price_of, True),
        }
        key, rev = sorters.get(sort, sorters["newest"])
        products.sort(key=key, reverse=rev)
        return jsonify({"ok": True, "products": [p.to_dict() for p in products], "count": len(products)})

    @app.get("/api/products/<int:product_id>")
    @login_required
    def get_product(product_id):
        product = db.session.get(Product, product_id)
        if not product:
            return api_error("Product not found", 404)
        return jsonify({"ok": True, "product": product.to_dict()})

    @app.post("/api/products")
    @login_required
    def create_product():
        product = Product()
        saved = []
        try:
            fields = read_product_fields(request.form)
            for k, v in fields.items():
                setattr(product, k, v)
            db.session.add(product)
            db.session.flush()
            _, _, saved = apply_media(product, request.form, request.files)
            db.session.commit()
        except ValueError as exc:
            db.session.rollback()
            return api_error(str(exc))
        except Exception:
            db.session.rollback()
            app.logger.exception("create_product failed")
            return api_error("Could not save the product", 500)
        return jsonify({"ok": True, "product": product.to_dict()}), 201

    @app.put("/api/products/<int:product_id>")
    @login_required
    def update_product(product_id):
        product = db.session.get(Product, product_id)
        if not product:
            return api_error("Product not found", 404)
        saved = []
        try:
            fields = read_product_fields(request.form, product)
            for k, v in fields.items():
                setattr(product, k, v)
            del_images, del_video, saved = apply_media(product, request.form, request.files)
            db.session.commit()
        except ValueError as exc:
            db.session.rollback()
            return api_error(str(exc))
        except Exception:
            db.session.rollback()
            cleanup_saved(saved)
            app.logger.exception("update_product failed")
            return api_error("Could not update the product", 500)
        for name in del_images:
            remove_file(IMAGE_DIR, name)
        if del_video:
            remove_file(VIDEO_DIR, del_video)
        return jsonify({"ok": True, "product": product.to_dict()})

    @app.post("/api/products/<int:product_id>/duplicate")
    @login_required
    def duplicate_product(product_id):
        src = db.session.get(Product, product_id)
        if not src:
            return api_error("Product not found", 404)
        copy_names = []
        try:
            clone = Product(
                name=(src.name + " (Copy)")[:160],
                slug=unique_slug(src.slug + "-copy"),
                description=src.description,
                folder_id=src.folder_id,
                mode=src.mode,
                status="draft",
                badges_json=src.badges_json,
                sku=(src.sku + "-COPY")[:60] if src.sku else "",
                price=src.price,
                mrp=src.mrp,
                stock_qty=src.stock_qty,
                low_stock_threshold=src.low_stock_threshold,
                variants_json=src.variants_json,
                base_unit=src.base_unit,
                base_price=src.base_price,
                stock_weight_g=src.stock_weight_g,
                slabs_json=src.slabs_json,
            )
            for img in src.images:
                ext = os.path.splitext(img.filename)[1]
                new_name = uuid.uuid4().hex + ext
                src_path = os.path.join(IMAGE_DIR, os.path.basename(img.filename))
                if os.path.exists(src_path):
                    with open(src_path, "rb") as fi, open(os.path.join(IMAGE_DIR, new_name), "wb") as fo:
                        fo.write(fi.read())
                    copy_names.append(new_name)
                    clone.images.append(ProductImage(filename=new_name, position=img.position, is_cover=img.is_cover))
            if src.video_path:
                ext = os.path.splitext(src.video_path)[1]
                vname = uuid.uuid4().hex + ext
                vpath = os.path.join(VIDEO_DIR, os.path.basename(src.video_path))
                if os.path.exists(vpath):
                    with open(vpath, "rb") as fi, open(os.path.join(VIDEO_DIR, vname), "wb") as fo:
                        fo.write(fi.read())
                    clone.video_path = vname
                    clone.video_duration = src.video_duration
            db.session.add(clone)
            db.session.commit()
        except Exception:
            db.session.rollback()
            for n in copy_names:
                remove_file(IMAGE_DIR, n)
            app.logger.exception("duplicate failed")
            return api_error("Could not duplicate the product", 500)
        return jsonify({"ok": True, "product": clone.to_dict()}), 201

    def _purge_product(product):
        names = [i.filename for i in product.images]
        video = product.video_path
        db.session.delete(product)
        return names, video

    @app.delete("/api/products/<int:product_id>")
    @login_required
    def delete_product(product_id):
        product = db.session.get(Product, product_id)
        if not product:
            return api_error("Product not found", 404)
        names, video = _purge_product(product)
        db.session.commit()
        for n in names:
            remove_file(IMAGE_DIR, n)
        remove_file(VIDEO_DIR, video)
        return jsonify({"ok": True})

    @app.post("/api/products/bulk")
    @login_required
    def bulk_products():
        payload = request.get_json(silent=True) or {}
        ids = [to_int(i, 0) for i in payload.get("ids", []) if to_int(i, 0)]
        action = payload.get("action")
        if not ids:
            return api_error("No products selected")
        products = Product.query.filter(Product.id.in_(ids)).all()
        if action in ("activate", "draft"):
            for p in products:
                p.status = "active" if action == "activate" else "draft"
        elif action == "move":
            target = payload.get("folder_id")
            if target in (None, "", "none"):
                target = None
            else:
                target = to_int(target, 0)
                if not db.session.get(Folder, target):
                    return api_error("Target folder not found", 404)
            for p in products:
                p.folder_id = target
        elif action == "delete":
            files = [_purge_product(p) for p in products]
            db.session.commit()
            for names, video in files:
                for n in names:
                    remove_file(IMAGE_DIR, n)
                remove_file(VIDEO_DIR, video)
            return jsonify({"ok": True, "affected": len(products)})
        else:
            return api_error("Unknown bulk action")
        db.session.commit()
        return jsonify({"ok": True, "affected": len(products)})

    # ----------------------------------------------------------- media library
    @app.get("/api/media")
    @login_required
    def media_library():
        items = []
        for p in Product.query.order_by(Product.updated_at.desc()).all():
            for img in p.images:
                items.append({"type": "image", "url": img.url, "product_id": p.id, "product": p.name, "cover": bool(img.is_cover)})
            if p.video_path:
                items.append(
                    {
                        "type": "video",
                        "url": "/static/uploads/videos/" + p.video_path,
                        "product_id": p.id,
                        "product": p.name,
                        "duration": p.video_duration,
                    }
                )
        return jsonify({"ok": True, "items": items})

    # ----------------------------------------------------------- errors
    @app.errorhandler(RequestEntityTooLarge)
    def too_large(_):
        return api_error("Upload too large. Reduce file sizes and retry.", 413)

    @app.errorhandler(HTTPException)
    def http_error(exc):
        if request.path.startswith("/api/"):
            return api_error(exc.description or exc.name, exc.code or 500)
        return exc

    @app.errorhandler(Exception)
    def unhandled(exc):
        app.logger.exception("Unhandled error")
        if request.path.startswith("/api/"):
            return api_error("Internal server error", 500)
        return "Internal server error", 500


app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", 5000)), debug=os.environ.get("FLASK_DEBUG") == "1")
