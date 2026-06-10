import requests
from bs4 import BeautifulSoup
import json
import re

def extract_colleges(url, state_name):
    print(f"Fetching {url}")
    response = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'})
    soup = BeautifulSoup(response.text, 'html.parser')
    colleges = []
    
    tables = soup.find_all('table', class_='wikitable')
    for table in tables:
        rows = table.find_all('tr')
        if not rows: continue
        
        # Find column indices
        headers = [th.text.strip().lower() for th in rows[0].find_all(['th', 'td'])]
        name_idx = -1
        loc_idx = -1
        
        for i, h in enumerate(headers):
            if 'name' in h or 'college' in h or 'institute' in h:
                name_idx = i
            if 'location' in h or 'district' in h or 'city' in h or 'place' in h:
                loc_idx = i
                
        if name_idx == -1: continue
        
        for row in rows[1:]:
            cols = row.find_all(['td', 'th'])
            if len(cols) > name_idx:
                c_name = cols[name_idx].text.strip()
                c_loc = cols[loc_idx].text.strip() if loc_idx != -1 and len(cols) > loc_idx else state_name
                
                c_name = re.sub(r'\[.*?\]', '', c_name)
                c_loc = re.sub(r'\[.*?\]', '', c_loc)
                
                if len(c_name) > 5 and ('College' in c_name or 'Institute' in c_name or 'University' in c_name or 'Technology' in c_name):
                    c_type = "Tier3"
                    if 'University' in c_name or 'IIT' in c_name or 'NIT' in c_name or 'IIIT' in c_name:
                        c_type = "University"
                    elif 'Deemed' in c_name:
                        c_type = "Deemed"
                    elif 'Institute of Technology' in c_name or 'Parishad' in c_name or 'Bharathi' in c_name or 'Vidya' in c_name:
                        c_type = "Private"
                        
                    colleges.append({"name": c_name, "location": c_loc, "type": c_type})
    return colleges

ap_url = "https://en.wikipedia.org/wiki/List_of_engineering_colleges_in_Andhra_Pradesh"
ts_url = "https://en.wikipedia.org/wiki/List_of_engineering_colleges_in_Telangana"

all_colleges = extract_colleges(ap_url, "Andhra Pradesh")
all_colleges.extend(extract_colleges(ts_url, "Telangana"))

seen = set()
unique_colleges = []
for c in all_colleges:
    if c['name'] not in seen:
        seen.add(c['name'])
        unique_colleges.append(c)

print(f"Extracted {len(unique_colleges)} colleges from Wikipedia.")
with open('extracted_colleges.json', 'w') as f:
    json.dump(unique_colleges, f, indent=4)
