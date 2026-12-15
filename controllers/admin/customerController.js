const User= require("../../models/userSchema");


const customerInfo= async(req,res)=>{
    try {
        const search = (req.query.search || '').trim();
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit=4;

        const filter = { isAdmin: false };
        if (search) {
            const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            filter.$or = [
                { name: { $regex: escapedSearch, $options: 'i' } },
                { email: { $regex: escapedSearch, $options: 'i' } },
            ];
        }

        const userData = await User.find(filter)
            .limit(limit)
            .skip((page - 1) * limit)
            .exec();

        const count = await User.countDocuments(filter);

        res.render('customers', {
            data: userData,
            totalPages: Math.max(1, Math.ceil(count / limit)),
            currentPage: page,
            search,
        });

    } catch (error) {
        res.redirect('/pageerror')
    }
}


const customerBlocked= async(req,res)=>{
    try {
        let id=req.query.id;
        await User.updateOne({_id:id},{$set:{isBlocked:true}});
        res.redirect("/admin/users")
    } catch (error) {
        res.redirect('/pageerror')
    }
}

const customerunBlocked= async(req,res)=>{
    try {
        let id=req.query.id;
        await User.updateOne({_id:id},{$set:{isBlocked:false}});
        res.redirect("/admin/users")
    } catch (error) {
        res.redirect('/pageerror')
    }
}



module.exports={
    customerInfo,
    customerBlocked,
    customerunBlocked,
}