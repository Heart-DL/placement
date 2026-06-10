import pandas as pd
import re
from nltk.corpus import stopwords
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.compose import ColumnTransformer
from sklearn.preprocessing import StandardScaler, OneHotEncoder
from sklearn.model_selection import train_test_split
import pickle

# Download stopwords if not already
import nltk
nltk.download('stopwords')

stop_words = set(stopwords.words('english'))

def preprocess_text(text):
    if pd.isna(text):
        return ""
    text = text.lower()
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    words = text.split()
    filtered = [w for w in words if w not in stop_words]
    return " ".join(filtered)

def load_and_preprocess_data():
    # Load training data
    df = pd.read_csv('datasets/training_data.csv')
    
    # Remove null values
    df.dropna(inplace=True)
    
    # Preprocess text columns
    df['student_interest'] = df['student_interest'].apply(preprocess_text)
    df['preferred_stream'] = df['preferred_stream'].apply(preprocess_text)
    
    # Combine features for vectorization
    df['combined_features'] = df['student_interest'] + " " + df['preferred_stream'] + " " + df['location']
    
    # Preprocessor using ColumnTransformer
    preprocessor = ColumnTransformer(
        transformers=[
            ('text', TfidfVectorizer(max_features=1000), 'combined_features'),
            ('num', StandardScaler(), ['marks']),
            ('cat', OneHotEncoder(handle_unknown='ignore'), ['category'])
        ]
    )
    
    # Transform
    X = preprocessor.fit_transform(df)
    
    # Labels (predict college instead of course)
    y = df['recommended_college']
    
    # Split data
    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42)
    
    # Save preprocessor using the same file name so it replaces the old one
    with open('models/vectorizer.pkl', 'wb') as f:
        pickle.dump(preprocessor, f)
    
    return X_train, X_test, y_train, y_test

if __name__ == "__main__":
    X_train, X_test, y_train, y_test = load_and_preprocess_data()
    print("Data preprocessing completed.")
    print(f"Training samples: {X_train.shape[0]}, Test samples: {X_test.shape[0]}")
