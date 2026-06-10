from flask import Flask, render_template, request, redirect, url_for, flash, jsonify
from flask_sqlalchemy import SQLAlchemy
from flask_login import LoginManager, UserMixin, login_user, login_required, logout_user, current_user
from werkzeug.security import generate_password_hash, check_password_hash
from sqlalchemy.exc import IntegrityError
from datetime import datetime
import pickle
import pandas as pd
import numpy as np

app = Flask(__name__)
app.config['SECRET_KEY'] = 'your_very_secret_key'
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///users.db'
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False

db = SQLAlchemy(app)
login_manager = LoginManager()
login_manager.login_view = 'login'
login_manager.init_app(app)

class User(UserMixin, db.Model):
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(150), unique=True, nullable=False)
    email = db.Column(db.String(150), unique=True, nullable=False)
    mobile = db.Column(db.String(20), nullable=True)
    password_hash = db.Column(db.String(256), nullable=False)

class ChatSession(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('user.id'), nullable=False)
    title = db.Column(db.String(200), nullable=False, default="New Chat")
    html_content = db.Column(db.Text, nullable=False, default="")
    state_json = db.Column(db.Text, nullable=False, default="{}")
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

@login_manager.user_loader
def load_user(user_id):
    return User.query.get(int(user_id))

def create_db():
    with app.app_context():
        db.create_all()

create_db()

model = None
vectorizer = None

def load_ml_artifacts():
    global model, vectorizer
    if model is None or vectorizer is None:
        try:
            with open('models/model.pkl', 'rb') as f:
                model = pickle.load(f)
            with open('models/vectorizer.pkl', 'rb') as f:
                vectorizer = pickle.load(f)
        except FileNotFoundError as exc:
            raise RuntimeError(
                "Required ML artifacts are missing. Ensure 'models/model.pkl' and 'models/vectorizer.pkl' exist."
            ) from exc

# Load comprehensive college dataset
colleges_df = pd.read_csv('datasets/ap_ts_colleges_comprehensive.csv')

colleges_df.columns = colleges_df.columns.str.strip()
colleges_df['college'] = colleges_df['college'].str.strip()
colleges_df['recommended_course'] = colleges_df['recommended_course'].str.strip()
colleges_df['location'] = colleges_df['location'].str.strip()


def predict_colleges(interests, marks, stream, location, category='OC'):
    try:
        user_rank = int(marks)
    except:
        user_rank = 100000

    text = f"{interests} {stream} {location}"
    input_data = pd.DataFrame([{
        'combined_features': text,
        'marks': user_rank,
        'category': category.upper()
    }])
    
    load_ml_artifacts()
    # Transform using preprocessor (loaded as 'vectorizer')
    X = vectorizer.transform(input_data)
    
    # Get class probabilities
    probas = model.predict_proba(X)[0]
    
    # Get all indices sorted descending by probability
    sorted_idx = np.argsort(probas)[::-1]
    sorted_colleges = model.classes_[sorted_idx]
    
    results = []
    category_col = f'cutoff_{category.lower()}'
    
    # First Priority: Find colleges that match BOTH rank and specific location using the ML model's sorted importance
    for college_name in sorted_colleges:
        college_rows = colleges_df[colleges_df['college'] == college_name]
        if not college_rows.empty:
            stream_match = college_rows[college_rows['recommended_course'].str.lower().str.contains(stream.lower(), na=False)]
            rows_to_check = stream_match if not stream_match.empty else college_rows
            
            matched_row = None
            for idx, row in rows_to_check.iterrows():
                # Location matching
                loc_match = True
                if location and location.lower() != "any":
                    if location.lower() not in str(row['location']).lower() and str(row['location']).lower() not in location.lower():
                        loc_match = False
                
                # Rank matching
                try:
                    cutoff = float(row[category_col])
                    if pd.isna(cutoff):
                        cutoff = float(row['max_rank'])
                except:
                    cutoff = float(row.get('max_rank', 0))
                
                if loc_match and user_rank <= cutoff:
                    matched_row = row
                    break
                    
            if matched_row is not None:
                results.append(matched_row.to_dict())
                if len(results) >= 5:
                    break
                    
    # Forceful Location Filter: In case ML probabilities deprioritized local colleges, directly search the dataset.
    if len(results) < 5 and location and location.lower() != "any":
        existing_colleges = [r['college'] for r in results]
        db_matches = colleges_df[colleges_df['location'].str.lower().str.contains(location.lower(), na=False)]
        for _, row in db_matches.iterrows():
            if row['college'] in existing_colleges: continue
            
            stream_match = stream.lower() in str(row['recommended_course']).lower()
            if not stream_match: continue
            
            try:
                cutoff = float(row[category_col])
                if pd.isna(cutoff): cutoff = float(row['max_rank'])
            except:
                cutoff = float(row.get('max_rank', 0))
                
            if user_rank <= cutoff:
                results.append(row.to_dict())
                existing_colleges.append(row['college'])
                if len(results) >= 5:
                    break

    fallback_msg = ""
    
    # If the user requested a specific location, only return matches from that location.
    # Do not fall back to colleges outside the requested area automatically.
    if len(results) == 0 and location and location.lower() != "any":
        location_matches = colleges_df[colleges_df['location'].str.lower().str.contains(location.lower(), na=False)]
        if location_matches.empty:
            fallback_msg = (
                f"We don't have college data for '{location}' in the current dataset. "
                "Please try another nearby city or use a broader location."
            )
        else:
            fallback_msg = (
                f"We couldn't find any colleges in {location} validating your rank of {user_rank} "
                "for the selected category. Please try a different category, rank, or location."
            )
        return [], stream, fallback_msg

    # Fallback: Ignore location if no location preference is set
    if len(results) == 0:
        fallback_msg = f"We couldn't find any colleges matching your exact request. Showing top alternatives across other regions:"
        
        for college_name in sorted_colleges:
            college_rows = colleges_df[colleges_df['college'] == college_name]
            if not college_rows.empty:
                stream_match = college_rows[college_rows['recommended_course'].str.lower().str.contains(stream.lower(), na=False)]
                rows_to_check = stream_match if not stream_match.empty else college_rows
                
                matched_row = None
                for idx, row in rows_to_check.iterrows():
                    try:
                        cutoff = float(row[category_col])
                        if pd.isna(cutoff): cutoff = float(row['max_rank'])
                    except:
                        cutoff = float(row.get('max_rank', 0))
                    
                    if user_rank <= cutoff:
                        matched_row = row
                        break
                        
                if matched_row is not None:
                    results.append(matched_row.to_dict())
                    if len(results) >= 5:
                        break
                        
    # Ultimate Fallback: User rank missed ALL official cutoffs across AP/TS, recommend default management possibilities.
    if not results:
        fallback_msg = f"Your rank ({user_rank}) is currently above the official cutoff brackets. Recommending highest-probability colleges (Management/Spot rounds):"
        for college_name in sorted_colleges[:5]:
            college_rows = colleges_df[colleges_df['college'] == college_name]
            if not college_rows.empty:
                stream_match = college_rows[college_rows['recommended_course'].str.lower().str.contains(stream.lower(), na=False)]
                row = stream_match.iloc[0] if not stream_match.empty else college_rows.iloc[0]
                results.append(row.to_dict())
                
    return results[:5], stream, fallback_msg


@app.route('/signup', methods=['GET', 'POST'])
def signup():
    if current_user.is_authenticated:
        return redirect(url_for('home'))
        
    error = None
    if request.method == 'POST':
        username = request.form.get('username')
        email = request.form.get('email')
        password = request.form.get('password')
        
        if not username or not email or not password:
            error = "All fields are required."
        else:
            existing_email = User.query.filter_by(email=email).first()
            existing_username = User.query.filter_by(username=username).first()
            if existing_email:
                error = "Email address already exists. Please use a different email."
            elif existing_username:
                error = "Username already taken. Please choose a different username."
            else:
                new_user = User(
                    username=username,
                    email=email,
                    password_hash=generate_password_hash(password, method='pbkdf2:sha256')
                )
                db.session.add(new_user)
                try:
                    db.session.commit()
                    return redirect(url_for('login'))
                except IntegrityError:
                    db.session.rollback()
                    error = "A user with this email or username already exists. Please choose another."
            
    return render_template('signup.html', error=error)

@app.route('/login', methods=['GET', 'POST'])
def login():
    if current_user.is_authenticated:
        return redirect(url_for('home'))
        
    error = None    
    if request.method == 'POST':
        email = request.form.get('email')
        password = request.form.get('password')
        
        user = User.query.filter_by(email=email).first()
        if user and check_password_hash(user.password_hash, password):
            login_user(user)
            return redirect(url_for('home'))
        else:
            error = "Invalid credentials."
            
    return render_template('login.html', error=error)

@app.route('/logout')
@login_required
def logout():
    logout_user()
    return redirect(url_for('login'))

@app.route("/")
@login_required
def home():
    return render_template("index.html", user=current_user)

@app.route("/update_profile", methods=["POST"])
@login_required
def update_profile():
    data = request.get_json()
    new_username = data.get('username', '').strip()
    new_mobile = data.get('mobile', '').strip()
    
    if new_username:
        existing = User.query.filter(User.username == new_username, User.id != current_user.id).first()
        if existing:
            return {"success": False, "message": "Username already taken."}
        current_user.username = new_username
        
    current_user.mobile = new_mobile if new_mobile else None
    db.session.commit()
    
    return {
        "success": True, 
        "message": "Profile updated.", 
        "username": current_user.username, 
        "mobile": current_user.mobile or ""
    }


@app.route("/chat", methods=["POST"])
@login_required
def chat():

    data = request.get_json()

    name = data.get("name")
    marks = data.get("marks")
    interests = data.get("interests")
    stream = data.get("stream")
    location = data.get("location")
    category = data.get("category", "OC")

    colleges, course, fallback_msg = predict_colleges(interests, marks, stream, location, category)

    reply_text = fallback_msg if fallback_msg else f"Based on official 2023 previous year cutoffs, here are the top colleges for {course} in your preferred region:"

    return {
        "reply": reply_text,
        "course": course,
        "colleges": colleges
    }

@app.route("/college_info", methods=["POST"])
@login_required
def college_info():
    data = request.get_json()
    query = data.get("college_name", "").lower().strip()
    
    if not query:
        return {"found": False, "message": "Please provide a college name."}
        
    matches = colleges_df[colleges_df['college'].str.lower().str.contains(query, na=False)]
    
    if matches.empty:
        return {"found": False, "message": f"Couldn't find any college matching '{query}' in our database."}
    
    # Get the exact matched college name (take the best match, i.e., the first one)
    college_name = matches.iloc[0]['college']
    college_data = matches[matches['college'] == college_name]
    
    courses_info = []
    for _, row in college_data.iterrows():
        caste_cutoffs = {
            "OC": int(row.get('cutoff_oc', row['max_rank'])),
            "EWS": int(row.get('cutoff_ews', row['max_rank'] * 1.05)),
            "BC": int(row.get('cutoff_bc', row['max_rank'] * 1.25)),
            "SC": int(row.get('cutoff_sc', row['max_rank'] * 1.6)),
            "ST": int(row.get('cutoff_st', row['max_rank'] * 1.9))
        }
        
        courses_info.append({
            "course": row['recommended_course'],
            "placement_rate": row['placement_rate'],
            "avg_package_lpa": row['avg_package_lpa'],
            "highest_package_lpa": row['highest_package_lpa'],
            "caste_cutoffs": caste_cutoffs
        })
        
    return {
        "found": True,
        "college": college_name,
        "location": college_data.iloc[0]['location'],
        "courses": courses_info
    }

@app.route("/sync_chat", methods=["POST"])
@login_required
def sync_chat():
    data = request.get_json()
    session_id = data.get("session_id")
    title = data.get("title", "New Chat")
    html_content = data.get("html_content", "")
    state_json = data.get("state_json", "{}")
    
    if session_id:
        chat_session = ChatSession.query.filter_by(id=session_id, user_id=current_user.id).first()
        if chat_session:
            if title and title != "New Chat":
                chat_session.title = title
            chat_session.html_content = html_content
            chat_session.state_json = state_json
            db.session.commit()
            return jsonify({"success": True, "session_id": chat_session.id})
            
    # Create new session if no valid ID matches
    new_chat = ChatSession(
        user_id=current_user.id,
        title=title,
        html_content=html_content,
        state_json=state_json
    )
    db.session.add(new_chat)
    db.session.commit()
    
    return jsonify({"success": True, "session_id": new_chat.id})

@app.route("/get_chats", methods=["GET"])
@login_required
def get_chats():
    sessions = ChatSession.query.filter_by(user_id=current_user.id).order_by(ChatSession.updated_at.desc()).all()
    return jsonify({
        "success": True,
        "sessions": [{"id": s.id, "title": s.title, "html_content": s.html_content, "state_json": s.state_json} for s in sessions]
    })

@app.route("/delete_chat", methods=["POST"])
@login_required
def delete_chat():
    data = request.get_json()
    session_id = data.get("session_id")
    if session_id:
        try:
            session_id = int(session_id)
        except (ValueError, TypeError):
            return jsonify({"success": False, "message": "Invalid session ID"})
            
        deleted = ChatSession.query.filter_by(id=session_id, user_id=current_user.id).delete()
        db.session.commit()
        if deleted > 0:
            return jsonify({"success": True})
        else:
            return jsonify({"success": False, "message": "Chat not found"})
    return jsonify({"success": False, "message": "No session ID provided"})




# Trigger DB Reload for history state preservation fix
if __name__ == "__main__":
    app.run(debug=True)