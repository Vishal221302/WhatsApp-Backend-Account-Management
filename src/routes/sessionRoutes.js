const express = require('express');
const router = express.Router();
const {
    createSession,
    getAllSessions,
    logoutSession,
    getChats,
    getMessages,
    sendMessage,
    deleteMessage,
    getChatInfo,
    getChatProfilePic,
    groupAction,
    getContacts,
    createGroup,
    getChatMedia,
    getStatus,
    postStatus,
    deleteStatus,
    setTypingState
} = require('../controllers/sessionController');

const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage() });

router.post('/init', createSession);
router.get('/', getAllSessions);
router.post('/logout', logoutSession);
router.get('/:sessionId/chats', getChats);
router.get('/:sessionId/chats/:chatId/messages', getMessages);
// Allow file upload for sending messages
router.post('/:sessionId/messages/send', upload.single('file'), sendMessage);
router.post('/:sessionId/messages/delete', deleteMessage);
router.get('/:sessionId/chats/:chatId/info', getChatInfo);
router.get('/:sessionId/chats/:chatId/pfp', getChatProfilePic);
router.post('/:sessionId/groups/:chatId/action', groupAction);
router.get('/:sessionId/contacts', getContacts);
router.post('/:sessionId/groups', createGroup);
router.get('/:sessionId/chats/:chatId/media', getChatMedia);
router.post('/:sessionId/chats/:chatId/typing', setTypingState);
router.get('/:sessionId/status', getStatus);
router.post('/:sessionId/status', upload.single('file'), postStatus);
router.delete('/:sessionId/status', deleteStatus); // ID in body

module.exports = router;
