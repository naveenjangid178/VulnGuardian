"""ML Model for vulnerability detection using TF-IDF and scikit-learn."""

import os
import pickle
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.multioutput import MultiOutputClassifier
from sklearn.pipeline import Pipeline

# Vulnerability types we detect
VULNERABILITY_TYPES = [
    "sql-injection",
    "xss",
    "path-traversal",
    "command-injection",
    "hardcoded-credentials",
    "improper-authentication",
]

# Model file path
MODEL_DIR = Path(__file__).parent / "models"
MODEL_PATH = MODEL_DIR / "vulnerability_classifier.pkl"


def generate_training_data() -> tuple[list[str], np.ndarray]:
    """Generate synthetic training data for vulnerability detection.

    Returns:
        Tuple of (code_samples, labels) where labels is a binary matrix
        of shape (n_samples, n_vulnerability_types)
    """
    # SQL Injection examples
    sql_injection_samples = [
        # Positive examples
        "cursor.execute(f\"SELECT * FROM users WHERE id = {user_id}\")",
        "query = \"SELECT * FROM users WHERE name = '\" + name + \"'\"",
        "db.execute(\"INSERT INTO users VALUES (\" + username + \", \" + password + \")\")",
        "cursor.execute(\"SELECT * FROM products WHERE category = '\" + category + \"'\")",
        "sql = \"UPDATE users SET email = '\" + email + \"' WHERE id = \" + str(user_id)",
        "db.raw(\"DELETE FROM orders WHERE user_id = \" + request.params.id)",
        "cursor.execute(\"SELECT * FROM accounts WHERE username = '\" + user + \"' AND password = '\" + pwd + \"'\")",
        "query = f\"SELECT * FROM data WHERE value > {threshold}\"",
        "db.query(\"SELECT * FROM logs WHERE message LIKE '%\" + term + \"%'\")",
        "cursor.execute(\"INSERT INTO events (type, data) VALUES ('\" + event_type + \"', '\" + event_data + \"')\")",
        # Negative examples (safe patterns)
        "cursor.execute(\"SELECT * FROM users WHERE id = %s\", (user_id,))",
        "query = \"SELECT * FROM users WHERE name = ?\"; db.execute(query, (name,))",
        "db.execute(\"INSERT INTO users VALUES (?, ?)\", (username, password))",
        "cursor.execute(\"SELECT * FROM products WHERE category = %s\", (category,))",
        "sql = \"UPDATE users SET email = %s WHERE id = %s\"; db.execute(sql, (email, user_id))",
    ]

    # XSS examples
    xss_samples = [
        # Positive examples
        "return f\"<div>{user_input}</div>\"",
        "response.write(\"<h1>Welcome \" + username + \"</h1>\")",
        "html = \"<script>alert('\" + message + \"')</script>\"",
        "element.innerHTML = user_data",
        "document.write(\"<img src='\" + url + \"'>\")",
        "return \"<p>\" + comment + \"</p>\"",
        "template = f\"<div class='{user_class}'>{content}</div>\"",
        "output = \"<a href='\" + link + \"'>Click</a>\"",
        "res.send(\"<script>var x = '\" + input + \"';</script>\")",
        "div.innerHTML = `<span>${unsafe_value}</span>`",
        # Negative examples (safe patterns)
        "return escape_html(user_input)",
        "response.write(escape(\"<h1>Welcome \" + username + \"</h1>\"))",
        "html = sanitize(\"<script>alert('\" + message + \"')</script>\")",
        "element.textContent = user_data",
        "document.createTextNode(user_input)",
        "return mark_safe(escape(comment))",
        "template = escape(f\"<div class='{user_class}'>{content}</div>\")",
        "output = escape(\"<a href='\" + link + \"'>Click</a>\")",
        "res.send(sanitize(\"<script>var x = '\" + input + \"';</script>\"))",
        "div.textContent = unsafe_value",
    ]

    # Path Traversal examples
    path_traversal_samples = [
        # Positive examples
        "with open(user_filename, 'r') as f: data = f.read()",
        "file_path = base_dir + '/' + request.params.file",
        "open(os.path.join(base, user_input), 'r')",
        "with open(\"/var/www/\" + filename) as f:",
        "path = os.path.join(uploads_dir, user_supplied_name)",
        "file = open(base_path + user_path, 'rb')",
        "shutil.copy(src, dest + user_filename)",
        "os.remove(user_controlled_path)",
        "with open(user_input, 'w') as f: f.write(data)",
        "File.open(user_filename, 'r')",
        # Negative examples (safe patterns)
        "safe_path = os.path.join(base_dir, secure_filename(user_filename))",
        "file_path = os.path.join(base_dir, os.path.basename(request.params.file))",
        "safe_name = secure_filename(user_input); open(os.path.join(base, safe_name), 'r')",
        "validated = validate_path(filename); with open(os.path.join('/var/www/', validated)) as f:",
        "safe_path = os.path.join(uploads_dir, secure_filename(user_supplied_name))",
        "file = open(os.path.join(base_path, secure_filename(user_path)), 'rb')",
        "safe_name = secure_filename(user_filename); shutil.copy(src, os.path.join(dest, safe_name))",
        "validated = validate_path(user_controlled_path); os.remove(validated)",
        "safe_name = secure_filename(user_input); with open(safe_name, 'w') as f: f.write(data)",
        "File.open(secure_filename(user_filename), 'r')",
    ]

    # Command Injection examples
    command_injection_samples = [
        # Positive examples
        "os.system(\"ping \" + user_input)",
        "subprocess.run(f\"ls {directory}\", shell=True)",
        "os.popen(\"cat \" + filename).read()",
        "subprocess.call(\"grep \" + pattern + \" file.txt\", shell=True)",
        "os.system(f\"tar -xzf {archive}\")",
        "subprocess.run([\"sh\", \"-c\", \"echo \" + user_input])",
        "os.system(\"curl \" + url)",
        "subprocess.Popen(f\"python script.py {arg}\", shell=True)",
        "commands.getstatusoutput(\"ls \" + directory)",
        "os.system(\"rm -rf \" + user_path)",
        # Negative examples (safe patterns)
        "subprocess.run([\"ping\", user_input], capture_output=True)",
        "subprocess.run([\"ls\", directory], capture_output=True)",
        "with open(filename, 'r') as f: data = f.read()",
        "subprocess.run([\"grep\", pattern, \"file.txt\"], capture_output=True)",
        "subprocess.run([\"tar\", \"-xzf\", archive], capture_output=True)",
        "subprocess.run([\"sh\", \"-c\", \"echo\"], input=user_input.encode())",
        "subprocess.run([\"curl\", url], capture_output=True)",
        "subprocess.run([\"python\", \"script.py\", arg], capture_output=True)",
        "subprocess.run([\"ls\", directory], capture_output=True)",
        "shutil.rmtree(user_path)",
    ]

    # Hardcoded Credentials examples
    hardcoded_credentials_samples = [
        # Positive examples
        "password = \"supersecret123\"",
        "api_key = \"sk_live_abcdef1234567890\"",
        "DB_PASSWORD = \"mysql_password_2024\"",
        "SECRET_KEY = \"django-insecure-xyz789\"",
        "TOKEN = \"ghp_abcdefghijklmnopqrstuvwxyz123456\"",
        "AWS_SECRET = \"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\"",
        "connection_string = \"Server=localhost;Database=mydb;User=admin;Password=P@ssw0rd!\"",
        "jwt_secret = \"my-super-secret-jwt-key-change-in-production\"",
        "encryption_key = \"32-byte-encryption-key-here-1234\"",
        "client_secret = \"GOCSPX-abcdefghijklmnopqrstuvwxyz\"",
        # Negative examples (safe patterns)
        "password = os.environ.get('DB_PASSWORD')",
        "api_key = os.getenv('API_KEY')",
        "DB_PASSWORD = config('DB_PASSWORD')",
        "SECRET_KEY = settings.SECRET_KEY",
        "TOKEN = secrets.token_hex(32)",
        "AWS_SECRET = os.environ['AWS_SECRET_ACCESS_KEY']",
        "connection_string = f\"Server={host};Database={db};User={user};Password={pwd}\"",
        "jwt_secret = get_secret('jwt_secret')",
        "encryption_key = key_management_service.get_key('encryption')",
        "client_secret = vault.get_secret('client_secret')",
    ]

    # Improper Authentication examples
    improper_auth_samples = [
        # Positive examples
        "if username == 'admin' and password == 'admin':",
        "if user.is_admin: return True",
        "return user.role == 'administrator'",
        "if token == 'hardcoded-token': authenticate()",
        "session['user_id'] = 1  # hardcoded admin",
        "if request.headers.get('X-Admin') == 'true':",
        "user = User.objects.get(username='admin')",
        "if password == 'password123': login(user)",
        "return True  # bypass auth for testing",
        "if user.id == 1: return admin_panel()",
        # Negative examples (safe patterns)
        "user = authenticate(username, password)",
        "if user and user.check_password(password): login(user)",
        "token = jwt.decode(request.token, secret_key)",
        "session['user_id'] = user.id",
        "if user.has_permission('admin'): return admin_panel()",
        "user = get_user_from_token(request.headers.get('Authorization'))",
        "if verify_password(password, user.hashed_password): login(user)",
        "current_user = get_current_user(request)",
        "if current_user and current_user.is_admin: return admin_panel()",
        "user = authenticate_with_2fa(username, password, totp_code)",
    ]

    # Combine all samples
    all_samples = (
        sql_injection_samples +
        xss_samples +
        path_traversal_samples +
        command_injection_samples +
        hardcoded_credentials_samples +
        improper_auth_samples
    )

    # Create labels (binary matrix)
    n_samples_per_type = len(sql_injection_samples)
    n_types = len(VULNERABILITY_TYPES)
    total_samples = len(all_samples)

    labels = np.zeros((total_samples, n_types), dtype=int)

    # Fill labels for each vulnerability type
    start = 0
    for i, samples in enumerate([
        sql_injection_samples,
        xss_samples,
        path_traversal_samples,
        command_injection_samples,
        hardcoded_credentials_samples,
        improper_auth_samples,
    ]):
        end = start + len(samples)
        # Positive samples (first half) get label 1
        n_pos = len(samples) // 2
        labels[start:start + n_pos, i] = 1
        start = end

    return all_samples, labels


class VulnerabilityClassifier:
    """Multi-label vulnerability classifier using TF-IDF + Logistic Regression."""

    def __init__(self):
        self.pipeline: Pipeline | None = None
        self.is_trained = False

    def train(self) -> None:
        """Train the vulnerability classifier."""
        print("Generating training data...")
        X, y = generate_training_data()

        print(f"Training on {len(X)} samples with {len(VULNERABILITY_TYPES)} vulnerability types...")

        # Create pipeline: TF-IDF -> MultiOutput Logistic Regression
        self.pipeline = Pipeline([
            ('tfidf', TfidfVectorizer(
                analyzer='char_wb',  # Character n-grams work well for code
                ngram_range=(3, 5),
                max_features=5000,
                lowercase=True,
            )),
            ('clf', MultiOutputClassifier(
                LogisticRegression(
                    max_iter=1000,
                    class_weight='balanced',
                    random_state=42,
                    solver='lbfgs',
                ),
                n_jobs=-1,
            )),
        ])

        self.pipeline.fit(X, y)
        self.is_trained = True
        print("Training complete!")

    def predict(self, code: str) -> dict[str, float]:
        """Predict vulnerability probabilities for a code snippet.

        Args:
            code: Source code to analyze

        Returns:
            Dictionary mapping vulnerability type to probability (0-1)
        """
        if not self.is_trained or self.pipeline is None:
            raise RuntimeError("Model not trained. Call train() first.")

        # Get prediction probabilities
        proba = self.pipeline.predict_proba([code])

        # MultiOutputClassifier returns list of arrays, one per label
        # Each array has shape (n_samples, n_classes) where n_classes=2
        results = {}
        for i, vuln_type in enumerate(VULNERABILITY_TYPES):
            # proba[i] has shape (1, 2), we want probability of class 1 (positive)
            prob = float(proba[i][0, 1]) if proba[i].shape[1] > 1 else 0.0
            results[vuln_type] = prob

        return results

    def predict_with_threshold(self, code: str, threshold: float = 0.5) -> dict[str, bool]:
        """Predict vulnerability presence with a threshold.

        Args:
            code: Source code to analyze
            threshold: Probability threshold for positive prediction

        Returns:
            Dictionary mapping vulnerability type to boolean
        """
        probabilities = self.predict(code)
        return {k: v >= threshold for k, v in probabilities.items()}

    def save(self, path: Path | None = None) -> None:
        """Save the trained model to disk."""
        if not self.is_trained or self.pipeline is None:
            raise RuntimeError("Model not trained. Nothing to save.")

        save_path = path or MODEL_PATH
        save_path.parent.mkdir(parents=True, exist_ok=True)

        with open(save_path, 'wb') as f:
            pickle.dump(self.pipeline, f)
        print(f"Model saved to {save_path}")

    def load(self, path: Path | None = None) -> bool:
        """Load a trained model from disk.

        Returns:
            True if loaded successfully, False otherwise
        """
        load_path = path or MODEL_PATH
        if not load_path.exists():
            return False

        try:
            with open(load_path, 'rb') as f:
                self.pipeline = pickle.load(f)
            self.is_trained = True
            print(f"Model loaded from {load_path}")
            return True
        except Exception as e:
            print(f"Failed to load model: {e}")
            return False


# Global classifier instance
_classifier: VulnerabilityClassifier | None = None


def get_classifier() -> VulnerabilityClassifier:
    """Get or create the global classifier instance."""
    global _classifier
    if _classifier is None:
        _classifier = VulnerabilityClassifier()
    return _classifier


def initialize_model() -> VulnerabilityClassifier:
    """Initialize the model: load if exists, otherwise train and save."""
    classifier = get_classifier()

    if not classifier.load():
        print("No existing model found. Training new model...")
        classifier.train()
        classifier.save()

    return classifier