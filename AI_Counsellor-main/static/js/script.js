console.log("AI Counsellor loaded");

const chatForm = document.getElementById('chat-form');
const chatMessages = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-message');
const sendBtn = document.getElementById('send-btn');

const state = {
    step: 0,
    name: '',
    category: '',
    marks: '',
    interests: '',
    stream: '',
    location: '',
    mode: ''
};

let currentSessionId = null;
let uiFocusTracker = 1;

window.deleteHistoryItem = async function(e, itemElement) {
    e.stopPropagation();
    if (!confirm("Are you sure you want to delete this chat permanently?")) return;
    
    const sessionId = itemElement.dataset.id;
    if (sessionId) {
        try {
            const res = await fetch("/delete_chat", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({ session_id: sessionId })
            });
            const data = await res.json();
            if (!data.success) {
                console.error("Failed to delete chat session.");
            }
        } catch(err) { console.error("Error deleting chat:", err); }
    }
    
    // Remove element from UI
    itemElement.remove();
    
    // If we deleted the actively viewed chat, force a refresh/clear
    if (itemElement.classList.contains('active')) {
        startNewChat();
    }
}

async function syncChatToServer(forceTitle = null) {
    if (!chatMessages.innerHTML.trim()) return;

    // Only persist to the backend if the user actually interacted!
    const userInteractions = chatMessages.querySelectorAll('.message.user');
    if (userInteractions.length === 0) return;

    const activeItem = document.querySelector('.history-item.active');
    const existingTitle = activeItem ? activeItem.innerText.trim() : 'New Chat';
    const domAnchorId = activeItem ? activeItem.dataset.id : (currentSessionId || `temp-${Date.now()}`);
    if (activeItem && !activeItem.dataset.id) activeItem.dataset.id = domAnchorId;
    
    let dynamicTitle = existingTitle;
    const isGeneric = existingTitle === 'New Chat' || existingTitle === 'Specific College Info' || existingTitle === 'Rank Prediction' || existingTitle.toLowerCase() === 'specific' || existingTitle.toLowerCase() === 'predict';

    if (isGeneric) {
        if (state.mode === 'specific') {
            const userMsgs = chatMessages.querySelectorAll('.message.user .message-content');
            if (userMsgs.length > 1) {
                dynamicTitle = userMsgs[1].innerText.substring(0, 25).trim();
                if (dynamicTitle.length < userMsgs[1].innerText.length) dynamicTitle += '...';
            } else {
                dynamicTitle = "Specific College Info";
            }
        } else if (state.mode === 'predict') {
            if (state.location && state.stream) {
                dynamicTitle = `${state.stream} in ${state.location}`;
            } else if (state.stream) {
                dynamicTitle = `${state.stream} Predict`;
            } else {
                dynamicTitle = `Rank Prediction`;
            }
        } else {
            const firstUserMsg = chatMessages.querySelector('.message.user .message-content');
            if (firstUserMsg) {
                dynamicTitle = firstUserMsg.innerText.substring(0, 25).trim();
                if (firstUserMsg.innerText.length > 25) dynamicTitle += '...';
            }
        }
    }
    
    const chatTitle = (forceTitle && forceTitle !== "New Chat") ? forceTitle : dynamicTitle;
    
    // Generate a normalized HTML state strictly for the database
    // This fully bypasses and fast-forwards frozen mid-animation typing frames
    const dummyContainer = document.createElement('div');
    dummyContainer.innerHTML = chatMessages.innerHTML;
    dummyContainer.querySelectorAll('.message-content[data-fulltext]').forEach(contentWrapper => {
        // Only trigger completion if it's currently actively broken/animating
        if (contentWrapper.querySelector('.typing-content')) {
            const rawText = contentWrapper.dataset.fulltext;
            if (typeof marked !== 'undefined') {
                contentWrapper.innerHTML = marked.parse(rawText);
            } else {
                contentWrapper.innerText = rawText;
            }
        }
    });

    const safeHTML = dummyContainer.innerHTML;
    const focusCapture = uiFocusTracker;
    
    try {
        const trueSessionId = String(domAnchorId).startsWith('temp-') ? null : domAnchorId;
        
        const res = await fetch("/sync_chat", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
                session_id: trueSessionId,
                title: chatTitle,
                html_content: safeHTML,
                state_json: JSON.stringify(state)
            })
        });
        const data = await res.json();
        
        if (data.success) {
            // Unconditionally bind the persistent DB ID back to the exact DOM container that initiated this
            const anchoredContainer = document.querySelector(`.history-item[data-id="${domAnchorId}"]`);
            if (anchoredContainer) {
                anchoredContainer.dataset.id = data.session_id;
                if (!anchoredContainer.innerText.includes(chatTitle) && chatTitle !== "Saved Session" && chatTitle !== "New Chat") {
                    anchoredContainer.innerHTML = `
                        <i class="far fa-message"></i> 
                        <span class="history-title-text">${chatTitle}</span>
                        <i class="fas fa-trash history-delete-btn" title="Delete Chat" style="display: block;" onclick="deleteHistoryItem(event, this.parentElement)"></i>
                    `;
                } else if (chatTitle === "New Chat" || chatTitle === "Saved Session") {
                    // Update only the delete button visibility if it retained a generic name but now has a valid db ID
                    let delBtn = anchoredContainer.querySelector('.history-delete-btn');
                    if (delBtn) delBtn.style.display = 'block';
                }
            }
            
            // Critical: Only rebind global states if the user has NOT navigated away during the fetch latency!
            if (focusCapture === uiFocusTracker) {
                currentSessionId = data.session_id;
            }
        }
    } catch (e) { console.error("Sync error:", e); }
}

function createHistoryItem(chatName, isNew) {
    const newItem = document.createElement('div');
    newItem.className = 'history-item';
    if (isNew) newItem.classList.add('active');

    // Store empty memory initially
    newItem.dataset.memory = '';

    // Create the icon and text
    newItem.innerHTML = `
        <i class="far fa-message"></i> 
        <span class="history-title-text">${chatName}</span>
        <i class="fas fa-trash history-delete-btn" title="Delete Chat" style="display: none;" onclick="deleteHistoryItem(event, this.parentElement)"></i>
    `;

    // Add click listener for switching chats
    newItem.addEventListener('click', function () {
        // If already active, do nothing
        if (this.classList.contains('active')) return;

        switchChatSession(this);
    });

    return newItem;
}

function switchChatSession(selectedItem) {
    const historyList = document.getElementById('chat-history-list');
    const currentActive = historyList.querySelector('.active');

    // Save current messages to the active item
    if (currentActive) {
        currentActive.dataset.memory = chatMessages.innerHTML;
        currentActive.classList.remove('active');
        syncChatToServer(currentActive.innerText.trim());
    }

    // Restore the selected item
    uiFocusTracker++;
    selectedItem.classList.add('active');
    chatMessages.innerHTML = selectedItem.dataset.memory || '';
    currentSessionId = selectedItem.dataset.id || null;

    try {
        if (selectedItem.dataset.state) {
            Object.assign(state, JSON.parse(selectedItem.dataset.state));
        }
    } catch(e) { console.error('Failed to parse state:', e); }

    // Disable inputs intelligently based on restored state or finished markers
    if (!chatMessages.innerHTML.trim() || chatMessages.innerHTML.includes('Based on your') || chatMessages.innerHTML.includes('Here are the details')) {
        if (chatInput) chatInput.disabled = true;
        if (sendBtn) sendBtn.disabled = true;
    } else {
        if (chatInput) chatInput.disabled = false;
        if (sendBtn) sendBtn.disabled = false;
    }

    scrollToBottom();
}

function startNewChat() {
    const historyList = document.getElementById('chat-history-list');

    // Block spamming "New Chat" if the current active slot is completely untouched
    const userInteractions = chatMessages.querySelectorAll('.message.user');
    
    if (userInteractions.length === 0 && chatMessages.innerHTML.trim() !== '') {
        // We are already inside a completely fresh, untouched new chat! 
        return;
    }

    // Only save the current session if user interacted
    if (userInteractions.length > 0) {
        const currentActive = historyList.querySelector('.active');
        if (currentActive) {
            currentActive.dataset.memory = chatMessages.innerHTML; // Save html to item
            currentActive.classList.remove('active');
            syncChatToServer(currentActive.innerText.trim());
        }
    } else {
        // Just quietly remove focus from active
        const currentActive = historyList.querySelector('.active');
        if (currentActive) currentActive.classList.remove('active');
    }

    // Add new active slot
    uiFocusTracker++;
    const newItem = createHistoryItem('New Chat', true, false);
    newItem.dataset.id = `temp-${Date.now()}`;
    const title = historyList.querySelector('.history-title');
    historyList.insertBefore(newItem, title.nextSibling);
    
    currentSessionId = null;

    // Reset UI and State
    chatMessages.innerHTML = '';
    state.step = 0;
    state.name = '';
    state.category = '';
    state.marks = '';
    state.interests = '';
    state.stream = '';
    state.location = '';
    state.mode = '';

    if (chatInput) {
        chatInput.disabled = false;
        chatInput.value = '';
    }
    if (sendBtn) sendBtn.disabled = false;

    nextQuestion();
}

// Fetch historical sessions on load
document.addEventListener('DOMContentLoaded', async () => {
    try {
        const res = await fetch('/get_chats');
        const data = await res.json();
        if (data.success && data.sessions.length > 0) {
            const historyList = document.getElementById('chat-history-list');
            data.sessions.forEach((s, idx) => {
                const isNew = (idx === 0);
                const item = createHistoryItem(s.title, isNew, true);
                item.dataset.id = s.id;
                item.dataset.memory = s.html_content;
                item.dataset.state = s.state_json || '{}';
                historyList.appendChild(item);
                
                if (isNew) {
                    currentSessionId = s.id;
                    chatMessages.innerHTML = s.html_content;
                    try {
                        Object.assign(state, JSON.parse(s.state_json || '{}'));
                    } catch(e) {}
                    
                    scrollToBottom();
                    
                    if (s.html_content.includes('Based on your') || s.html_content.includes('Here are the details')) {
                        if (chatInput) chatInput.disabled = true;
                        if (sendBtn) sendBtn.disabled = true;
                    }
                }
            });
        } else {
            startNewChat();
        }
    } catch(e) {
        console.error(e);
        startNewChat();
    }
});

function scrollToBottom() {
    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function typeText(element, text, speed = 20) {
    return new Promise(resolve => {
        element.innerHTML = '<span class="typing-content"></span><span class="bot-typing"></span>';
        const contentEl = element.querySelector('.typing-content');
        let i = 0;

        const typeInterval = setInterval(() => {
            if (i < text.length) {
                contentEl.innerHTML += text.charAt(i);
                i++;
                scrollToBottom();
            } else {
                clearInterval(typeInterval);
                const cursor = element.querySelector('.bot-typing');
                if (cursor) cursor.remove();

                // If marked is defined, parse markdown
                if (typeof marked !== 'undefined') {
                    contentEl.innerHTML = marked.parse(text);
                }
                resolve();
            }
        }, speed);
    });
}

async function botMessage(text, typeAnimate = true) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message bot';
    
    // Safely encode for HTML data attribute
    const safeText = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    
    msgDiv.innerHTML = `
        <div class="message-avatar">
            <i class="fas fa-robot" style="color: white; font-size: 14px;"></i>
        </div>
        <div class="message-content" data-fulltext="${safeText}"></div>
    `;
    chatMessages.appendChild(msgDiv);

    const contentDiv = msgDiv.querySelector('.message-content');

    if (typeAnimate) {
        // Disable input while typing
        if (chatInput) chatInput.disabled = true;
        if (sendBtn) sendBtn.disabled = true;

        await typeText(contentDiv, text);

        if (chatInput) {
            chatInput.disabled = false;
            chatInput.focus();
        }
        if (sendBtn) sendBtn.disabled = false;
    } else {
        if (typeof marked !== 'undefined') {
            contentDiv.innerHTML = marked.parse(text);
        } else {
            contentDiv.innerText = text;
        }
    }

    scrollToBottom();
    syncChatToServer();
}

function userMessage(text) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message user';
    msgDiv.innerHTML = `
        <div class="message-avatar">U</div>
        <div class="message-content">${text.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>
    `;
    chatMessages.appendChild(msgDiv);
    scrollToBottom();
    syncChatToServer();
}

async function nextQuestion() {
    if (state.mode === 'specific') {
        if (state.step === 1) {
            await botMessage("Which college would you like to know about? (e.g., 'Andhra University', 'CBIT', 'VNR')");
        }
        return;
    }

    switch (state.step) {
        case 0:
            await botMessage("Hello! I am your AI career chatbot. Do you want me to predict top colleges based on your profile, or do you want info about a specific college? (Reply 'predict' or 'specific')");
            break;
        case 1:
            // Skipped since we extract username dynamically
            break;
        case 2:
            await botMessage(`Nice to meet you, ${state.name}! What is your category? (e.g., OC, BC, SC, ST, EWS)`);
            break;
        case 3:
            await botMessage("Got it. What was your EAMCET rank (or marks)?");
            break;
        case 4:
            await botMessage("Tell me some of your interests (e.g., Coding, Networking, Hardware, Artificial Intelligence, Business).");
            break;
        case 5:
            await botMessage("Which stream or course do you prefer? (e.g., CSE, ECE, AI, Data Science)");
            break;
        case 6:
            await botMessage("Finally, which city or area do you prefer for your college? (e.g., Hyderabad, Warangal)");
            break;
    }
}

async function queryBackend() {
    // Show a loading/thinking message
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message bot thinking-msg';
    msgDiv.innerHTML = `
        <div class="message-avatar"><i class="fas fa-robot" style="color:white;font-size:14px;"></i></div>
        <div class="message-content"><span class="bot-typing"></span></div>
    `;
    chatMessages.appendChild(msgDiv);
    scrollToBottom();

    try {
        const res = await fetch("/chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(state)
        });

        const data = await res.json();

        // Remove thinking message
        const thinkingMsg = document.querySelector('.thinking-msg');
        if (thinkingMsg) thinkingMsg.remove();

        // Format reply using markdown
        let finalReply = `### ${data.reply}\n\n`;

        if (data.colleges && data.colleges.length > 0) {
            finalReply += `Based on your **rank of ${state.marks}**, here are some excellent engineering colleges matching your profile in or around **${state.location}**:\n\n`;
            data.colleges.forEach(c => {
                finalReply += `### 🏫 ${c.college}\n`;
                finalReply += `- **Location:** ${c.location}\n`;
                finalReply += `- **Base Eligibility (Rank):** ${c.min_rank} - ${c.max_rank}\n`;
                finalReply += `- **Category Cutoffs (Approximate Max Rank):**\n`;
                finalReply += `  - **OC:** ${c.cutoff_oc || c.max_rank} | **EWS:** ${c.cutoff_ews || parseInt(c.max_rank*1.05)} | **BC:** ${c.cutoff_bc || parseInt(c.max_rank*1.25)} | **SC:** ${c.cutoff_sc || parseInt(c.max_rank*1.6)} | **ST:** ${c.cutoff_st || parseInt(c.max_rank*1.9)}\n`;
                finalReply += `- **Placement Rate:** ${c.placement_rate}%\n`;
                finalReply += `- **Average Package:** ${c.avg_package_lpa} LPA | **Highest:** ${c.highest_package_lpa} LPA\n\n`;
            });
        } else {
            finalReply += `No colleges were found for **${state.location}** with your current profile. ${data.reply}`;
        }

        await botMessage(finalReply, false);

        // Reset state for a new query
        state.step = 0;
        state.mode = '';
        await new Promise(resolve => setTimeout(resolve, 2000));
        await botMessage("Would you like to explore other career paths or colleges? Do you want me to 'predict' colleges or search for a 'specific' one?");

    } catch (e) {
        console.error(e);
        const thinkingMsg = document.querySelector('.thinking-msg');
        if (thinkingMsg) thinkingMsg.remove();
        await botMessage("Sorry, I encountered an error connecting to my inference server. Please try again.");
    }
}

async function queryCollegeInfo(collegeName) {
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message bot thinking-msg';
    msgDiv.innerHTML = `
        <div class="message-avatar"><i class="fas fa-robot" style="color:white;font-size:14px;"></i></div>
        <div class="message-content"><span class="bot-typing"></span></div>
    `;
    chatMessages.appendChild(msgDiv);
    scrollToBottom();

    try {
        const res = await fetch("/college_info", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ college_name: collegeName })
        });

        const data = await res.json();

        const thinkingMsg = document.querySelector('.thinking-msg');
        if (thinkingMsg) thinkingMsg.remove();

        if (!data.found) {
            await botMessage(data.message);
            await new Promise(resolve => setTimeout(resolve, 1000));
            await botMessage("Please try another college name, or type 'restart' to begin a new chat.");
            return;
        }

        let finalReply = `### 🏫 ${data.college}\n**Location:** ${data.location}\n\n`;
        finalReply += `Here are the details for the courses offered:\n\n`;

        data.courses.forEach(c => {
            finalReply += `#### 📚 ${c.course}\n`;
            finalReply += `- **Placement Rate:** ${c.placement_rate}%\n`;
            finalReply += `- **Packages:** Avg ${c.avg_package_lpa} LPA | Highest ${c.highest_package_lpa} LPA\n`;
            finalReply += `- **Category Cutoffs (Approximate Max Rank):**\n`;
            finalReply += `  - **OC:** ${c.caste_cutoffs.OC} | **EWS:** ${c.caste_cutoffs.EWS} | **BC:** ${c.caste_cutoffs.BC} | **SC:** ${c.caste_cutoffs.SC} | **ST:** ${c.caste_cutoffs.ST}\n\n`;
        });

        await botMessage(finalReply, false);

        state.step = 0;
        state.mode = '';
        await new Promise(resolve => setTimeout(resolve, 2000));
        await botMessage("Would you like to explore other career paths or colleges? Do you want to 'predict' colleges or search for a 'specific' one?");

    } catch (e) {
        console.error(e);
        const thinkingMsg = document.querySelector('.thinking-msg');
        if (thinkingMsg) thinkingMsg.remove();
        await botMessage("Sorry, I encountered an error connecting to my inference server. Please try again.");
    }
}

if (chatForm) {
    chatForm.addEventListener("submit", async function (e) {
        e.preventDefault();

        const text = chatInput.value.trim();
        if (!text) return;

        // Clear input immediately to feel responsive
        chatInput.value = "";

        userMessage(text);

        if (state.step === 0) {
            const lcText = text.toLowerCase();
            if (lcText.includes('predict')) {
                state.mode = 'predict';
                state.name = typeof currentUserName !== 'undefined' ? currentUserName : 'User';
                state.step = 2; // Skip name collection step entirely
                await nextQuestion();
            } else if (lcText.includes('specific') || lcText.includes('college')) {
                state.mode = 'specific';
                state.step = 1;
                await nextQuestion();
            } else {
                await botMessage("Please choose by typing either 'predict' or 'specific'.");
            }
            return;
        }

        if (state.mode === 'specific') {
            if (state.step === 1) {
                if (text.toLowerCase() === 'restart') {
                    state.step = 0;
                    state.mode = '';
                    await nextQuestion();
                    return;
                }
                await queryCollegeInfo(text);
            }
            return;
        }

        // if mode is predict
        if (state.mode === 'predict') {
            if (state.step === 2) {
                const validCategories = ['oc', 'bc', 'sc', 'st', 'ews'];
                if (!validCategories.includes(text.toLowerCase().replace(/[^a-z]/g, ''))) {
                    await botMessage("Please enter a valid category (OC, BC, SC, ST, EWS).");
                    return;
                }
                state.category = text.toUpperCase().replace(/[^A-Z]/g, '');
                state.step = 3;
                await nextQuestion();
            }
            else if (state.step === 3) {
                const rank = parseInt(text.replace(/,/g, '').trim());
                if (isNaN(rank) || rank <= 0 || rank > 500000) {
                    await botMessage("Please enter a valid numeric EAMCET rank (e.g., 5000, 89994).");
                    return;
                }
                state.marks = rank;
                state.step = 4;
                await nextQuestion();
            }
            else if (state.step === 4) {
                if (text.length < 3) {
                    await botMessage("Please provide a bit more detail about your interests (at least 3 characters).");
                    return;
                }
                state.interests = text;
                state.step = 5;
                await nextQuestion();
            }
            else if (state.step === 5) {
                if (text.length < 2) {
                    await botMessage("Please enter a valid stream or course (e.g., CSE, ECE, AI).");
                    return;
                }
                state.stream = text;
                state.step = 6;
                await nextQuestion();
            }
            else if (state.step === 6) {
                if (text.length < 3) {
                    await botMessage("Please enter a valid city or location (e.g., Hyderabad, Visakhapatnam).");
                    return;
                }
                state.location = text;
                state.step = 7; // To prevent multiple submits
                await queryBackend();
            }
        }
    });
}

// Profile Modal Logic
const profileBtn = document.getElementById('userProfileBtn');
const profileModal = document.getElementById('profileModal');
const closeProfileModal = document.getElementById('closeProfileModal');
const saveProfileBtn = document.getElementById('saveProfileBtn');

if (profileBtn && profileModal) {
    profileBtn.addEventListener('click', () => {
        profileModal.classList.add('active');
        document.getElementById('profileMessage').className = 'profile-message';
        document.getElementById('profileMessage').innerText = '';
    });

    closeProfileModal.addEventListener('click', () => {
        profileModal.classList.remove('active');
    });

    profileModal.addEventListener('click', (e) => {
        if (e.target === profileModal) profileModal.classList.remove('active');
    });

    saveProfileBtn.addEventListener('click', async () => {
        const username = document.getElementById('profileUsername').value.trim();
        const mobile = document.getElementById('profileMobile').value.trim();
        const msgDiv = document.getElementById('profileMessage');
        
        saveProfileBtn.disabled = true;
        saveProfileBtn.innerText = "Saving...";
        
        try {
            const res = await fetch("/update_profile", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username, mobile })
            });
            const data = await res.json();
            
            if (data.success) {
                msgDiv.className = 'profile-message success';
                msgDiv.innerText = data.message;
                
                // Update UI visually
                document.querySelector('.user-profile span').innerText = data.username;
                document.querySelector('.user-profile .avatar').innerText = data.username[0].toUpperCase();
                currentUserName = data.username;
                
                setTimeout(() => profileModal.classList.remove('active'), 1500);
            } else {
                msgDiv.className = 'profile-message error';
                msgDiv.innerText = data.message;
            }
        } catch (err) {
            msgDiv.className = 'profile-message error';
            msgDiv.innerText = "Error connecting to server.";
        }
        
        saveProfileBtn.disabled = false;
        saveProfileBtn.innerText = "Save changes";
    });
}

window.addEventListener('load', () => {
    if (chatMessages && chatMessages.childElementCount === 0 && state.step === 0) {
        nextQuestion();
    }
});