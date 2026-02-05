const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const fs = require('fs');
const path = require('path');

class ClientManager {
    constructor(io) {
        this.io = io;
        this.clients = new Map(); // sessionId -> Client instance
        this.clientInfo = new Map(); // sessionId -> { status, userInfo }
    }

    async initializeClient(sessionId) {
        if (this.clients.has(sessionId)) {
            console.log(`Client ${sessionId} already exists.`);
            return;
        }

        console.log(`Initializing client for session: ${sessionId}`);
        this.updateStatus(sessionId, 'initializing');

        const client = new Client({
            authStrategy: new LocalAuth({ clientId: sessionId }),
            puppeteer: {
                headless: true,
                args: [
                    '--no-sandbox',
                    '--disable-setuid-sandbox',
                    '--disable-dev-shm-usage',
                    '--disable-accelerated-2d-canvas',
                    '--no-first-run',
                    '--no-zygote',
                    '--disable-gpu'
                ]
            }
        });

        this.setupEventListeners(client, sessionId);

        try {
            this.clients.set(sessionId, client);
            await client.initialize();
        } catch (error) {
            console.error(`Failed to initialize client ${sessionId}:`, error);
            this.updateStatus(sessionId, 'error');
            this.clients.delete(sessionId);
        }
    }

    setupEventListeners(client, sessionId) {
        client.on('qr', async (qr) => {
            console.log(`QR received for ${sessionId}`);
            this.updateStatus(sessionId, 'qr_ready');
            try {
                const qrImage = await qrcode.toDataURL(qr);
                this.io.emit('qr_code', { sessionId, qr: qrImage });
            } catch (err) {
                console.error('Error generating QR code', err);
            }
        });

        client.on('ready', async () => {
            console.log(`Client ${sessionId} is ready!`);

            let userInfo = {};
            try {
                const wid = client.info.wid._serialized;
                const pushname = client.info.pushname;
                const number = client.info.wid.user;
                const platform = client.info.platform;
                let profilePicUrl = '';
                try {
                    profilePicUrl = await client.getProfilePicUrl(wid);
                } catch (e) { console.error('Error fetching pfp', e); }

                userInfo = { wid, pushname, number, platform, profilePicUrl };
            } catch (err) {
                console.error('Error fetching client info', err);
            }

            this.updateStatus(sessionId, 'ready', userInfo);
            this.io.emit('client_ready', { sessionId, userInfo });
        });

        client.on('authenticated', () => {
            console.log(`Client ${sessionId} authenticated`);
            this.updateStatus(sessionId, 'authenticated');
            this.io.emit('client_authenticated', { sessionId });
        });

        client.on('auth_failure', (msg) => {
            console.error(`Client ${sessionId} auth failure`, msg);
            this.updateStatus(sessionId, 'auth_failure');
            this.io.emit('client_auth_failure', { sessionId, msg });
        });

        client.on('disconnected', (reason) => {
            console.log(`Client ${sessionId} disconnected:`, reason);
            this.updateStatus(sessionId, 'disconnected');
            this.io.emit('client_disconnected', { sessionId, reason });
            this.clients.delete(sessionId);
            // Optional: Auto-reconnect logic could go here
        });

        // Experimental: Listen for typing status updates
        // Note: whatsapp-web.js support for this varies by version
        try {
            client.on('chat_update', async (chat) => {
                // console.log(`[Chat Update] ${chat.id._serialized}`, chat);
                // Check common presence properties if available (depends on wwebjs internal structures)
                // Some versions expose 'isTyping' on chat
                /*
                if (chat.isTyping !== undefined) {
                     this.io.emit('contact_typing', {
                         sessionId,
                         chatId: chat.id._serialized,
                         isTyping: chat.isTyping
                     });
                }
                */
            });
        } catch (e) {
            console.log('chat_update event not supported');
        }

        client.on('call', async (call) => {
            console.log('Incoming call:', call);
            this.io.emit('whatsapp_incoming_call', {
                sessionId,
                call: {
                    id: call.id,
                    from: call.from,
                    isVideo: call.isVideo,
                    isGroup: call.isGroup,
                    timestamp: call.timestamp
                }
            });
        });

        // Listen to ALL messages (incoming + outgoing) to sync across devices
        client.on('message_create', async (message) => {
            try {
                // Ignore status updates
                if (message.from === 'status@broadcast' || message.id.remote === 'status@broadcast') {
                    return;
                }

                const chat = await message.getChat();
                let media = null;
                if (message.hasMedia) {
                    try {
                        const downloadedMedia = await message.downloadMedia();
                        if (downloadedMedia) {
                            media = {
                                mimetype: downloadedMedia.mimetype,
                                data: downloadedMedia.data,
                                filename: downloadedMedia.filename
                            };
                        }
                    } catch (e) {
                        console.error('Error downloading media for new message', e);
                    }
                }

                let quotedMessage = null;
                if (message.hasQuotedMsg) {
                    try {
                        const quotedMsg = await message.getQuotedMessage();
                        if (quotedMsg) {
                            let participant = null;
                            if (!quotedMsg.fromMe) {
                                try {
                                    const contact = await quotedMsg.getContact();
                                    participant = {
                                        name: contact.name,
                                        pushname: contact.pushname,
                                        number: contact.number
                                    };
                                } catch (e) { }
                            }

                            quotedMessage = {
                                id: quotedMsg.id._serialized,
                                body: quotedMsg.body,
                                type: quotedMsg.type,
                                fromMe: quotedMsg.fromMe,
                                hasMedia: quotedMsg.hasMedia,
                                participant: participant
                            };
                        }
                    } catch (e) { console.error("Failed to get quoted message for new message", e); }
                }

                this.io.emit('message_received', {
                    sessionId,
                    message: {
                        id: message.id._serialized,
                        from: message.from,
                        to: message.to,
                        body: message.body,
                        timestamp: message.timestamp,
                        fromMe: message.fromMe,
                        hasMedia: message.hasMedia,
                        media: media,
                        type: message.type,
                        chatId: chat.id._serialized,
                        chatName: chat.name || chat.formattedTitle || chat.id.user,
                        isGroup: chat.isGroup,
                        quotedMessage: quotedMessage,
                        sender: await (async () => {
                            try {
                                const contact = await message.getContact();
                                return {
                                    name: contact.name,
                                    pushname: contact.pushname,
                                    number: contact.number
                                };
                            } catch (e) { return {}; }
                        })()
                    }
                });
            } catch (e) {
                console.error('Error handling message_create', e);
            }
        });

        client.on('message_ack', (msg, ack) => {
            // ACK_ERROR = -1;
            // ACK_PENDING = 0;
            // ACK_SERVER = 1; (Sent)
            // ACK_DEVICE = 2; (Delivered)
            // ACK_READ = 3; (Read)
            // ACK_PLAYED = 4;

            this.io.emit('message_ack', {
                sessionId,
                msgId: msg.id._serialized,
                ack,
                chatId: msg.to
            });
        });
    }

    updateStatus(sessionId, status, userInfo = null) {
        const current = this.clientInfo.get(sessionId) || {};
        const newInfo = { ...current, status };
        if (userInfo) newInfo.userInfo = userInfo;

        this.clientInfo.set(sessionId, newInfo);
        this.io.emit('status_update', { sessionId, status, userInfo: newInfo.userInfo });
    }

    getClient(sessionId) {
        return this.clients.get(sessionId);
    }

    getAllClients() {
        const clientsList = [];
        for (const [sessionId, info] of this.clientInfo.entries()) {
            clientsList.push({ sessionId, ...info });
        }
        return clientsList;
    }

    async getChats(sessionId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chats = await client.getChats();

            // Filter out status updates
            const validChats = chats.filter(chat => chat.id._serialized !== 'status@broadcast');

            // Explicitly sort by timestamp (newest first) to ensure order
            validChats.sort((a, b) => b.timestamp - a.timestamp);

            // Enrich with profile pics (Strictly limit to top 15 for performance)
            const topChats = validChats.slice(0, 15);
            const otherChats = validChats.slice(15);

            const enrichedTopChats = await Promise.all(topChats.map(async (chat) => {
                let profilePicUrl = '';
                try {
                    // Try to get profile pic
                    const contact = await chat.getContact();
                    profilePicUrl = await contact.getProfilePicUrl();
                } catch (e) {
                    // ignore generic pfp fetch errors
                }

                return {
                    id: chat.id._serialized,
                    name: chat.name || chat.formattedTitle || chat.id.user,
                    unreadCount: chat.unreadCount,
                    isGroup: chat.isGroup,
                    timestamp: chat.timestamp,
                    profilePicUrl: profilePicUrl,
                    lastMessage: {
                        body: chat.lastMessage?.body || '',
                        type: chat.lastMessage?.type || ''
                    }
                };
            }));

            // Map the rest efficiently without fetching pfp
            const formattedOtherChats = otherChats.map(chat => ({
                id: chat.id._serialized,
                name: chat.name || chat.formattedTitle || chat.id.user,
                unreadCount: chat.unreadCount,
                isGroup: chat.isGroup,
                isGroup: chat.isGroup,
                timestamp: chat.timestamp,
                lastMessage: {
                    body: chat.lastMessage?.body || '',
                    type: chat.lastMessage?.type || ''
                }
            }));

            return [...enrichedTopChats, ...formattedOtherChats];
        } catch (error) {
            console.error('Error fetching chats:', error);
            throw error;
        }
    }

    async getMessages(sessionId, chatId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chat = await client.getChatById(chatId);
            const messages = await chat.fetchMessages({ limit: 50 }); // Reduced limit for performance with media

            const messagesWithMedia = await Promise.all(messages.map(async (msg) => {
                let media = null;
                if (msg.hasMedia) {
                    try {
                        const downloadedMedia = await msg.downloadMedia();
                        if (downloadedMedia) {
                            media = {
                                mimetype: downloadedMedia.mimetype,
                                data: downloadedMedia.data,
                                filename: downloadedMedia.filename
                            };
                        }
                    } catch (e) {
                        console.error(`Failed to download media for msg ${msg.id._serialized}`, e);
                    }
                }

                let quotedMessage = null;
                if (msg.hasQuotedMsg) {
                    try {
                        const quotedMsg = await msg.getQuotedMessage();
                        if (quotedMsg) {
                            // Extract necessary media info if any
                            let quotedMedia = null;
                            /* // Optimization: Don't download quoted media automatically to save bandwidth
                           if (quotedMsg.hasMedia) { 
                               // ... extraction logic if needed
                           } */

                            let participant = null;
                            if (!quotedMsg.fromMe) {
                                try {
                                    const contact = await quotedMsg.getContact();
                                    participant = {
                                        name: contact.name,
                                        pushname: contact.pushname,
                                        number: contact.number
                                    };
                                } catch (e) { }
                            }

                            quotedMessage = {
                                id: quotedMsg.id._serialized,
                                body: quotedMsg.body,
                                type: quotedMsg.type,
                                fromMe: quotedMsg.fromMe,
                                hasMedia: quotedMsg.hasMedia,
                                participant: participant
                            };
                        }
                    } catch (e) { console.error("Failed to get quoted message", e); }
                }

                let sender = null;
                if (!msg.fromMe) {
                    try {
                        const contact = await msg.getContact();
                        sender = {
                            name: contact.name,
                            pushname: contact.pushname,
                            number: contact.number
                        };
                    } catch (e) { console.error("Failed to get contact for msg", e); }
                }

                return {
                    id: msg.id._serialized,
                    from: msg.from,
                    to: msg.to,
                    body: msg.body,
                    timestamp: msg.timestamp,
                    fromMe: msg.fromMe,
                    hasMedia: msg.hasMedia,
                    type: msg.type,
                    ack: msg.ack,
                    media: media,
                    quotedMessage: quotedMessage,
                    sender: sender
                };
            }));

            return messagesWithMedia;
        } catch (error) {
            console.error('Error fetching messages:', error);
            throw error;
        }
    }

    async deleteMessage(sessionId, chatId, messageId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chat = await client.getChatById(chatId);
            // We need to fetch messages to find the specific one. 
            // In a production app, we might want to store messages or have a better way, 
            // but for now, fetching recent messages is the standard wwebjs way if we don't have the object.
            // Increased limit slightly to ensure we find it if it's recent.
            const messages = await chat.fetchMessages({ limit: 50 });
            const msg = messages.find(m => m.id._serialized === messageId);

            if (!msg) throw new Error('Message not found (it might be too old or not loaded)');

            await msg.delete(true); // true = delete for everyone
            return { success: true };
        } catch (error) {
            console.error('Error deleting message:', error);
            throw error;
        }
    }

    async sendMessage(sessionId, chatId, content, options = {}, file = null) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const sendOptions = {};
            if (options.quotedMessageId) {
                sendOptions.quotedMessageId = options.quotedMessageId;
            }

            let result;
            if (file) {
                const { MessageMedia } = require('whatsapp-web.js');
                const media = new MessageMedia(file.mimetype, file.buffer.toString('base64'), file.originalname);
                result = await client.sendMessage(chatId, media, { ...sendOptions, caption: content || '' });
            } else {
                result = await client.sendMessage(chatId, content, sendOptions);
            }

            return {
                id: result.id._serialized,
                timestamp: result.timestamp,
                status: result.ack
            };
        } catch (error) {
            console.error('Error sending message:', error);
            throw error;
        }
    }

    async getChatInfo(sessionId, chatId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chat = await client.getChatById(chatId);
            let participants = [];

            let about = '';
            if (chat.isGroup) {
                // Fetch participants with admin status
                for (const p of chat.participants) {
                    const contact = await client.getContactById(p.id._serialized);
                    participants.push({
                        id: p.id._serialized,
                        number: p.id.user,
                        name: contact.name,
                        pushname: contact.pushname,
                        isAdmin: p.isAdmin,
                        isSuperAdmin: p.isSuperAdmin
                    });
                }
            } else {
                // For DM, just get the contact info
                const contact = await chat.getContact();
                try {
                    about = await contact.getAbout();
                } catch (e) {
                    console.log('Failed to fetch about', e);
                }
                participants.push({
                    id: contact.id._serialized,
                    number: contact.number,
                    name: contact.name,
                    pushname: contact.pushname
                });
            }

            return {
                id: chat.id._serialized,
                name: chat.name,
                description: chat.description || '',
                about: about,
                isGroup: chat.isGroup,
                participants: participants,
                isReadOnly: chat.isReadOnly, // e.g. if you are not participant
                unreadCount: chat.unreadCount,
                timestamp: chat.timestamp
            };
        } catch (error) {
            console.error('Error fetching chat info:', error);
            throw error;
        }
    }

    async groupAction(sessionId, chatId, action, payload) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chat = await client.getChatById(chatId);
            if (!chat.isGroup) throw new Error('Not a group chat');

            switch (action) {
                case 'subject':
                    await chat.setSubject(payload.subject);
                    break;
                case 'description':
                    await chat.setDescription(payload.description);
                    break;
                case 'add':
                    // payload.participants should be array of IDs
                    await chat.addParticipants(payload.participants);
                    break;
                case 'remove':
                    // payload.participants should be array of IDs
                    await chat.removeParticipants(payload.participants);
                    break;
                case 'promote':
                    await chat.promoteParticipants(payload.participants);
                    break;
                case 'demote':
                    await chat.demoteParticipants(payload.participants);
                    break;
                default:
                    throw new Error('Invalid action');
            }
            return { success: true };
        } catch (error) {
            console.error(`Error performing group action ${action}:`, error);
            throw error;
        }
    }

    async getContacts(sessionId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const contacts = await client.getContacts();
            // Filter out groups and invalid contacts
            const validContacts = contacts.filter(c => c.isUser && !c.isGroup && c.name);

            return validContacts.map(c => ({
                id: c.id._serialized,
                name: c.name,
                pushname: c.pushname,
                number: c.number,
                profilePicUrl: '' // can fetch lazily if needed
            }));
        } catch (error) {
            console.error('Error fetching contacts:', error);
            throw error;
        }
    }

    async createGroup(sessionId, name, participants) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const result = await client.createGroup(name, participants);
            // result is { gid: '...', missingParticipants: [] }
            return {
                gid: result.gid._serialized,
                missingParticipants: result.missingParticipants
            };
        } catch (error) {
            console.error('Error creating group:', error);
            throw error;
        }
    }

    async restoreSessions() {
        // Assuming default LocalAuth directory structure: .wwebjs_auth/session-<id>
        const authPath = path.join(process.cwd(), '.wwebjs_auth');

        if (!fs.existsSync(authPath)) {
            console.log('No auth directory found, skipping restoration.');
            return;
        }

        try {
            const dirs = fs.readdirSync(authPath);
            for (const dir of dirs) {
                if (dir.startsWith('session-')) {
                    const sessionId = dir.replace('session-', '');
                    console.log(`Restoring session: ${sessionId}`);
                    this.initializeClient(sessionId);
                }
            }
        } catch (err) {
            console.error('Error scanning auth directory:', err);
        }
    }

    async logoutClient(sessionId) {
        const client = this.clients.get(sessionId);
        if (client) {
            try {
                await client.logout();
            } catch (e) {
                console.error('Error during whatsapp logout:', e);
            } finally {
                this.cleanupSession(sessionId);
            }
        } else {
            this.cleanupSession(sessionId);
        }
    }

    cleanupSession(sessionId) {
        this.clients.delete(sessionId);
        this.clientInfo.delete(sessionId);
        this.io.emit('client_logged_out', { sessionId });

        // Manual FS cleanup if needed (LocalAuth usually does it on logout, but just to be sure)
        // Note: fs.rmSync requires Node 14+
        const authPath = path.join(process.cwd(), '.wwebjs_auth', `session-${sessionId}`);
        if (fs.existsSync(authPath)) {
            try {
                fs.rmSync(authPath, { recursive: true, force: true });
                console.log(`Deleted auth data for ${sessionId}`);
            } catch (e) {
                console.error(`Failed to delete auth data for ${sessionId}`, e);
            }
        }
    }
    async getChatMedia(sessionId, chatId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chat = await client.getChatById(chatId);
            // Fetch more messages to find media
            const messages = await chat.fetchMessages({ limit: 100 });

            const media = [];
            const docs = [];
            const links = [];

            for (const msg of messages) {
                // Media (Images/Videos)
                if (msg.hasMedia && (msg.type === 'image' || msg.type === 'video')) {
                    media.push({
                        id: msg.id._serialized,
                        type: msg.type,
                        timestamp: msg.timestamp,
                        mimetype: msg._data?.mimetype, // access internal data if needed or msg.media data structure if cached
                        body: msg.body
                    });
                }

                // Documents
                if (msg.hasMedia && msg.type === 'document') {
                    docs.push({
                        id: msg.id._serialized,
                        type: msg.type,
                        timestamp: msg.timestamp,
                        filename: msg._data?.filename || 'Document',
                        mimetype: msg._data?.mimetype,
                        size: msg._data?.fileSize
                    });
                }

                // Links
                if (msg.body && (msg.body.includes('http://') || msg.body.includes('https://'))) {
                    const urlRegex = /(https?:\/\/[^\s]+)/g;
                    const found = msg.body.match(urlRegex);
                    if (found) {
                        found.forEach(url => {
                            links.push({
                                id: msg.id._serialized,
                                url: url,
                                timestamp: msg.timestamp,
                                text: msg.body
                            });
                        });
                    }
                }
            }

            return { media, docs, links };
        } catch (error) {
            console.error('Error fetching chat media:', error);
            throw error;
        }
    }
    async sendTypingState(sessionId, chatId, isTyping) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            const chat = await client.getChatById(chatId);
            if (isTyping) {
                await chat.sendStateTyping();
            } else {
                await chat.clearState();
            }
            return { success: true };
        } catch (error) {
            console.error('Error setting typing state:', error);
            throw error;
        }
    }

    async getStatus(sessionId) {
        console.log(`[getStatus] Called for session '${sessionId}'`);
        const client = this.clients.get(sessionId);
        if (!client) {
            console.error(`[getStatus] Client not found. Available keys: ${Array.from(this.clients.keys()).join(', ')}`);
            throw new Error('Client not found');
        }

        try {
            // In wwebjs, status updates are messages in 'status@broadcast'
            const statusChat = await client.getChatById('status@broadcast');
            const messages = await statusChat.fetchMessages({ limit: 20 }); // Reduced limit for performance

            const myStatus = [];
            const otherStatusesMap = new Map();

            // Process in parallel
            await Promise.all(messages.map(async (msg) => {
                const isMe = msg.fromMe;
                const authorId = msg.author || msg.from;

                let media = null;
                if (msg.hasMedia) {
                    try {
                        const downloadedMedia = await msg.downloadMedia();
                        if (downloadedMedia) {
                            media = {
                                mimetype: downloadedMedia.mimetype,
                                data: downloadedMedia.data,
                                filename: downloadedMedia.filename
                            };
                        }
                    } catch (e) {
                        console.error("Failed to download status media", e);
                    }
                }

                const statusItem = {
                    id: msg.id._serialized,
                    body: msg.body,
                    type: msg.type,
                    timestamp: msg.timestamp,
                    hasMedia: msg.hasMedia,
                    media: media
                };

                if (isMe) {
                    myStatus.push(statusItem);
                } else {
                    if (!otherStatusesMap.has(authorId)) {
                        let contactName = authorId;
                        try {
                            const contact = await client.getContactById(authorId);
                            contactName = contact.name || contact.pushname || contact.number;
                        } catch (e) { }

                        otherStatusesMap.set(authorId, {
                            id: authorId,
                            name: contactName,
                            statuses: []
                        });
                    }
                    otherStatusesMap.get(authorId).statuses.push(statusItem);
                }
            }));

            // Convert map to array and sort by latest timestamp
            const otherStatuses = Array.from(otherStatusesMap.values()).map(userStatus => {
                userStatus.statuses.sort((a, b) => b.timestamp - a.timestamp);
                userStatus.timestamp = userStatus.statuses[0]?.timestamp || 0;
                return userStatus;
            }).sort((a, b) => b.timestamp - a.timestamp);

            myStatus.sort((a, b) => b.timestamp - a.timestamp);

            return { myStatus, otherStatuses };

        } catch (error) {
            console.error('Error fetching status:', error);
            return { myStatus: [], otherStatuses: [] };
        }
    }

    async postStatus(sessionId, content, file = null) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            if (file) {
                const { MessageMedia } = require('whatsapp-web.js');
                const media = new MessageMedia(file.mimetype, file.buffer.toString('base64'), file.originalname);
                await client.sendMessage('status@broadcast', media, { caption: content || '' });
            } else {
                await client.sendMessage('status@broadcast', content);
            }
            return { success: true };
        } catch (error) {
            console.error('Error posting status:', error);
            throw error;
        }
    }

    async deleteStatus(sessionId, statusId) {
        const client = this.clients.get(sessionId);
        if (!client) throw new Error('Client not found');

        try {
            // We need to find the message first. It's in 'status@broadcast'.
            // Fetching recent messages from status chat to find it.
            const statusChat = await client.getChatById('status@broadcast');
            const messages = await statusChat.fetchMessages({ limit: 50 });
            const msg = messages.find(m => m.id._serialized === statusId);

            if (msg) {
                await msg.delete(true); // true for 'delete for everyone'
                return { success: true };
            } else {
                throw new Error('Status not found');
            }
        } catch (error) {
            console.error('Error deleting status:', error);
            throw error;
        }
    }
}

module.exports = ClientManager;
