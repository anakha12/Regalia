const session = require('express-session');
const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema(
    {
        _id: { type: String, required: true },
        session: { type: mongoose.Schema.Types.Mixed, required: true },
        expires: { type: Date, required: true, index: { expires: 0 } },
    },
    { versionKey: false }
);

const SessionModel = mongoose.models.Session || mongoose.model('Session', sessionSchema);

/**
 * MongoDB-backed session store for express-session so user/admin sessions
 * persist across browser refreshes and server/nodemon restarts.
 */
class MongoSessionStore extends session.Store {
    constructor(options = {}) {
        super();
        this.ttlMs = options.ttlMs || 72 * 60 * 60 * 1000;
    }

    get(sid, callback) {
        SessionModel.findById(sid)
            .lean()
            .then((doc) => {
                if (!doc) return callback(null, null);
                if (doc.expires && new Date(doc.expires).getTime() <= Date.now()) {
                    return SessionModel.deleteOne({ _id: sid })
                        .then(() => callback(null, null))
                        .catch(() => callback(null, null));
                }
                return callback(null, doc.session);
            })
            .catch((err) => callback(err));
    }

    set(sid, sess, callback) {
        const expires =
            sess && sess.cookie && sess.cookie.expires
                ? new Date(sess.cookie.expires)
                : new Date(Date.now() + this.ttlMs);
        const serialized = JSON.parse(JSON.stringify(sess));

        SessionModel.findByIdAndUpdate(
            sid,
            { _id: sid, session: serialized, expires },
            { upsert: true, new: true }
        )
            .then(() => callback && callback(null))
            .catch((err) => callback && callback(err));
    }

    destroy(sid, callback) {
        SessionModel.deleteOne({ _id: sid })
            .then(() => callback && callback(null))
            .catch((err) => callback && callback(err));
    }

    touch(sid, sess, callback) {
        const expires =
            sess && sess.cookie && sess.cookie.expires
                ? new Date(sess.cookie.expires)
                : new Date(Date.now() + this.ttlMs);

        SessionModel.updateOne({ _id: sid }, { $set: { expires } })
            .then(() => callback && callback(null))
            .catch((err) => callback && callback(err));
    }
}

module.exports = MongoSessionStore;
