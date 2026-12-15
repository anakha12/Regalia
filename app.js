const express= require('express');
const app= express();
const path= require('path');
const env=require('dotenv').config();
const session=require('express-session');
const passport= require('./config/passport');
const db= require('./config/db');
const MongoSessionStore = require('./config/sessionStore');
const userRouter= require('./routes/userRouter');
const req = require('express/lib/request');
const flash = require('connect-flash');
const adminRouter=require('./routes/adminRouter');
const Razorpay = require("razorpay");
const { formatISTDateTime, formatISTDate } = require('./helpers/dateFormatter');

db();



app.set('trust proxy', 1);

app.use(express.json());
app.use(express.urlencoded({extended:true}));
app.use(session({
    secret:process.env.SESSION_SECRET || 'regalia-luxury-session-secret',
    resave:false,
    saveUninitialized:false,
    store: new MongoSessionStore(),
    cookie:{
        secure:false,
        httpOnly:true,
        sameSite:'lax',
        maxAge:72*60*60*1000
    }
}));

app.use(flash());
app.use((req, res, next) => {
    res.locals.messages = req.flash();
    next();
});
app.use(passport.initialize());
app.use(passport.session());
app.use((req, res, next) => {
    res.locals.user = req.session.user || null;
    next();
});

app.locals.formatOrderId = (orderId, fallbackId) => {
    let digits = String(orderId || '').replace(/\D/g, '');
    if (digits.length < 6 && fallbackId) {
        digits += String(fallbackId).replace(/\D/g, '');
    }
    return digits ? `#${digits.slice(-6).padStart(6, '0')}` : '#000000';
};
app.locals.formatISTDateTime = formatISTDateTime;
app.locals.formatISTDate = formatISTDate;

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });

app.use((req,res,next)=>{
    res.set('cache-control','no-store');
    next();
})

app.set('view engine','ejs')
app.set('views',[path.join(__dirname,'views/user'),path.join(__dirname,'views/admin')])
app.use(express.static(path.join(__dirname,"public")));


app.use('/',userRouter);

app.use('/admin',adminRouter);

app.use((req,res,next)=>{
    res.status(404).render("page-404");
})

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`server running on port ${PORT}`);
});

module.exports= app;