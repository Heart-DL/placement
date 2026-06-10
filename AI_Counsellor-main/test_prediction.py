from app import predict_colleges

try:
    print("Testing for rank 89994, course AI, location Visakhapatnam")
    colleges, course, fallback = predict_colleges(
        interests="I love AI and machine learning",
        marks=89994,
        stream="Artificial Intelligence",
        location="Visakhapatnam"
    )
    print(f"Predicted course stream fallback: {course}")
    print("Top 5 Colleges:")
    for c in colleges:
        print(f"- {c['college']} (Min Rank: {c['min_rank']}, Max Rank: {c['max_rank']}, Placements: {c['placement_rate']}%)")
        
    print("\nTesting for rank 1500, course CS, location Hyderabad")
    colleges, course, fallback = predict_colleges(
        interests="I like coding and algorithms",
        marks=1500,
        stream="Computer Science",
        location="Hyderabad"
    )
    for c in colleges:
        print(f"- {c['college']} (Min Rank: {c['min_rank']}, Max Rank: {c['max_rank']})")

except Exception as e:
    import traceback
    traceback.print_exc()
