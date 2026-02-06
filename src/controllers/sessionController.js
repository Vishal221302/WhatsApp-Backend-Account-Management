exports.createSession = async (req, res) => {
    const { sessionId } = req.body;
    if (!sessionId) return res.status(400).json({ error: 'sessionId required' });

    try {
        await req.clientManager.initializeClient(sessionId);
        res.json({ success: true, message: 'Initialization started' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getAllSessions = (req, res) => {
    const sessions = req.clientManager.getAllClients();
    res.json(sessions);
};

exports.logoutSession = async (req, res) => {
    const { sessionId } = req.body;
    try {
        await req.clientManager.logoutClient(sessionId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

exports.getChats = async (req, res) => {
    const { sessionId } = req.params;
    try {
        const chats = await req.clientManager.getChats(sessionId);
        res.json(chats);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getMessages = async (req, res) => {
    const { sessionId, chatId } = req.params;
    try {
        const messages = await req.clientManager.getMessages(sessionId, chatId);
        res.json(messages);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.deleteMessage = async (req, res) => {
    const { sessionId } = req.params;
    const { chatId, messageId } = req.body;
    try {
        await req.clientManager.deleteMessage(sessionId, chatId, messageId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.sendMessage = async (req, res) => {
    const { sessionId } = req.params;
    const { chatId, content, options: optionsStr } = req.body;
    const file = req.file;

    try {
        let options = {};
        if (optionsStr) {
            try {
                options = JSON.parse(optionsStr);
            } catch (e) {
                // ignore
            }
        }

        const result = await req.clientManager.sendMessage(sessionId, chatId, content, options, file);
        res.json({ success: true, message: result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}
exports.getChatProfilePic = async (req, res) => {
    const { sessionId, chatId } = req.params;
    try {
        const result = await req.clientManager.getProfilePic(sessionId, chatId);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getChatInfo = async (req, res) => {
    const { sessionId, chatId } = req.params;
    try {
        const info = await req.clientManager.getChatInfo(sessionId, chatId);
        res.json(info);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.groupAction = async (req, res) => {
    const { sessionId, chatId } = req.params;
    const { action, payload } = req.body;
    try {
        await req.clientManager.groupAction(sessionId, chatId, action, payload);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getContacts = async (req, res) => {
    const { sessionId } = req.params;
    try {
        const contacts = await req.clientManager.getContacts(sessionId);
        res.json(contacts);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.createGroup = async (req, res) => {
    const { sessionId } = req.params;
    const { name, participants } = req.body;
    try {
        const result = await req.clientManager.createGroup(sessionId, name, participants);
        res.json({ success: true, group: result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getChatMedia = async (req, res) => {
    const { sessionId, chatId } = req.params;
    try {
        const media = await req.clientManager.getChatMedia(sessionId, chatId);
        res.json(media);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getStatus = async (req, res) => {
    const { sessionId } = req.params;
    try {
        const status = await req.clientManager.getStatus(sessionId);
        res.json(status);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.postStatus = async (req, res) => {
    const { sessionId } = req.params;
    const { content } = req.body;
    const file = req.file;

    try {
        await req.clientManager.postStatus(sessionId, content, file);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.setTypingState = async (req, res) => {
    const { sessionId, chatId } = req.params;
    const { isTyping } = req.body;
    try {
        await req.clientManager.sendTypingState(sessionId, chatId, isTyping);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.deleteStatus = async (req, res) => {
    const { sessionId, statusId } = req.params; // statusId passed in URL or body? URL is better for DELETE
    try {
        // ID might need encoding if passed in URL, but usually serialized IDs are safe enough or sent in body.
        // Let's assume it's sent in the body to avoid URL encoding issues with '@' etc if any.
        // Actually, REST DELETE usually takes ID in URL. We will decode it.
        // Or we can just use body for safety. Let's use body for simpler implementation with potentially complex IDs.
        // Wait, standard is URL. Let's try body for safety as wwebjs IDs are long.
        // Express DELETE supports body.

        await req.clientManager.deleteStatus(sessionId, req.body.statusId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};
