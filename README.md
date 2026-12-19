# ShopDeck – E-commerce Admin Panel

Flask + SQLite backend, jQuery + Bootstrap 5 front end, webcam face login (face-api.js).

```
ecommerce-admin/
├── app.py              # Flask app, auth, REST API, upload validation
├── models.py           # SQLAlchemy models
├── requirements.txt
├── templates/          # login.html, index.html
└── static/
    ├── css/style.css
    ├── js/face-auth.js # login + first-time enrollment
    ├── js/app.js       # whole admin GUI
    └── uploads/{images,videos}/
```

## 1. Install
```bash
cd ecommerce-admin
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## 2. Initialise the database
The SQLite file (`instance/shop.db`) and a random session secret (`instance/secret.key`) are created automatically on first start. To create the tables explicitly:
```bash
flask --app app init-db
```

## 3. Run
```bash
python app.py                      # http://127.0.0.1:5000
```
Optional env vars: `PORT`, `SECRET_KEY`, `FLASK_DEBUG=1`, `COOKIE_SECURE=1` (when served over HTTPS).

## 4. Enroll the first admin face
1. Open <http://localhost:5000/login> (browsers only allow the camera on `localhost` or HTTPS).
2. First visit shows **Set up your store admin**: enter your name and a backup password/PIN (min 4 chars).
3. Allow the camera, wait for the **Camera Ready** pill, face the camera in good light and click **Capture & Enroll My Face**. Three samples are averaged into one 128-number descriptor and you're signed in.
4. Next time, the scanner starts automatically. **Use Fallback Password** is always available.
5. Re-enroll later from **Settings → Face authentication**.

The face library and its models load from the jsDelivr CDN, so the browser needs internet access on first load.

## Notes
- Face match: Euclidean distance ≤ 0.5 (`FACE_MATCH_THRESHOLD` in `app.py`). The comparison runs on the server so the stored descriptor is never sent to the browser.
- Login attempts are rate-limited (8 failures / 2 minutes per IP, in memory).
- Uploads: JPG/PNG/WEBP ≤ 5 MB (max 5 per product), MP4/WEBM ≤ 30 MB and ≤ 20 s. Files are checked by MIME type **and** magic bytes, and stored under random names.
- Shortcuts: `/` focuses search.
- For production use a real WSGI server, e.g. `gunicorn app:app`, behind HTTPS.
