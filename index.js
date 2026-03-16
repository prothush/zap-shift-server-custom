const express = require("express")
const cors = require("cors")
const cookieParser = require("cookie-parser")
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const admin = require("firebase-admin");
require("dotenv").config()

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const app = express()
const port = process.env.PORT || 3000;

app.use(express.json())
app.use(cookieParser())
app.use(cors({
  origin: "http://localhost:5173",
  credentials: true
}))

const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

var serviceAccount = require("./zap-shift-admin-key.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});



const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.nb7mme0.mongodb.net/?appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {

    const db = client.db("parcelDB")
    const parcelsCollection = db.collection("parcelsCollection")
    const paymentsCollection = db.collection("paymentsCollection")
    const usersCollection = db.collection("users")
    const ridersCollection = db.collection("riders")
    const trackingsCollection = db.collection("tracking")

    // Custom Middleware

    // Custom Login Middleware

    const verifyToken = (req, res, next) => {
      const token = req.cookies.token
      if (!token) {
        return res.status(401).send({ message: "Unauthorized" });
      }
      jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
        if (err) {
          return res.status(401).send({ message: "Unauthorized" });
        }
        req.user = decoded
        next()
      })
    }

    const verifyRole = (...roles) => {
      return (req, res, next) => {
        console.log("Inside role", req.user)
        if (!roles.includes(req.user.role)) {
          return res.status(401).send({ message: "Invalid token" });
        }
        next()
      }
    }


    app.get("/users", verifyToken, async (req, res) => {
      const { search } = req.query;

      let query = {};

      if (search) {
        query.email = {
          $regex: search,
          $options: "i", // case insensitive
        };
      }

      const result = await usersCollection
        .find(query)
        .limit(10) // limit results for safety
        .toArray();

      res.send(result);
    })




    app.post("/users", async (req, res) => {
      try {
        const email = req.body.email;
        const userExists = await usersCollection.findOne({ email })
        if (userExists) {
          return res.status(200).send({ message: "User already exists", inserted: false })
        }
        const user = req.body
        const result = await usersCollection.insertOne(user)
        res.send(result)

      }
      catch (error) {
        res.status(500).send({ message: "Failed to insert the user" })
      }

    })

    app.patch("/users/role/:id", verifyToken, verifyRole("admin"), async (req, res) => {
      const { id } = req.params
      const { role } = req.body

      const result = await usersCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { role } }
      )
      res.send(result)
    })

    app.get("/users/role/:email", verifyToken, async (req, res) => {
      try {
        const email = req.params.email;

        if (!email) {
          return res.status(400).json({
            success: false,
            message: "Email is required",
          });
        }

        const user = await usersCollection.findOne(
          { email: email },
          // { projection: { role: 1 } }
        );

        if (!user) {
          return res.status(404).json({
            success: false,
            message: "User not found",
          });
        }

        res.send({ role: user.role || "user" });

      } catch (error) {
        res.status(500).json({
          success: false,
          message: "Failed to get role",
          error: error.message,
        });
      }
    });


    app.post("/parcels", verifyToken, async (req, res) => {
      try {
        const data = req.body;
        const result = await parcelsCollection.insertOne(data)
        res.send(result)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to insert the parcel" })
      }
    })

    app.get("/parcels", verifyToken, async (req, res) => {
      try {
        const { email, paymentStatus, deliveryStatus } = req.query

        let query = {}

        if (email) {
          query = { createdBy: email }
        }

        if (paymentStatus) {
          query.paymentStatus = paymentStatus
        }

        if (deliveryStatus) {
          query.deliveryStatus = deliveryStatus
        }
        const options = {
          sort: { createdAt: -1 }
        }

        const result = await parcelsCollection.find(query, options).toArray()
        res.send(result)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to load the parcel" })
      }
    })

    app.get("/parcels/:id", verifyToken, async (req, res) => {
      try {
        const id = req.params.id
        const query = {
          _id: new ObjectId(id)
        }
        const result = await parcelsCollection.findOne(query)
        res.send(result)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to load the parcel" })
      }
    })

    app.delete("/parcels/:id", verifyToken, async (req, res) => {
      try {
        const id = req.params.id
        const query = { _id: new ObjectId(id) }
        const result = await parcelsCollection.deleteOne(query)
        res.send(result)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to delete the parcel" })
      }
    })

    app.get("/payments", verifyToken, async (req, res) => {
      try {
        const email = req.query.email
        if (req.user.email !== email) {
          return res.status(401).send({ message: "Unauthorized access" })
        }

        const query = email ? { email: email } : {}
        const options = {
          sort: {
            create_at: -1
          }
        }
        const result = await paymentsCollection.find(query, options).toArray()
        res.send(result)

      }
      catch (error) {
        res.status(500).send({ message: "Failed to load the payments" })
      }

    })

    app.post("/payments", verifyToken, async (req, res) => {
      try {
        const { parcelId, email, amount, paymentMethod, transactionId } = req.body
        const updateParcel = await parcelsCollection.updateOne(
          { _id: new ObjectId(parcelId) },
          {
            $set: {
              paymentStatus: "paid",
              paid_at_string: new Date().toISOString(),
              paid_at: new Date()
            }
          }
        )
        const paymentDoc = {
          parcelId,
          email,
          amount,
          paymentMethod,
          transactionId,
          payment_status: "paid",
          created_at: new Date().toISOString()

        }
        const result = await paymentsCollection.insertOne(paymentDoc)
        res.send(result)

      }
      catch (error) {
        res.status(500).send({ message: "Failed to insert the payments" })
      }
    })


    app.post('/create-payment-intent', async (req, res) => {
      try {
        const amountInCents = req.body.amountInCents
        const paymentIntent = await stripe.paymentIntents.create({
          amount: amountInCents, // amount in cents
          currency: 'usd',
          automatic_payment_methods: { enabled: true },
        });

        res.json({ clientSecret: paymentIntent.client_secret });
      } catch (error) {
        res.status(500).json({ error: error.message });
      }
    });


    app.get("/pending/riders", verifyToken, verifyRole("admin"), async (req, res) => {
      try {
        const pendingRiders = await ridersCollection.find({ status: "pending" }).toArray()
        res.send(pendingRiders)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to load pending riders" })

      }
    })

    app.post("/riders", verifyToken, async (req, res) => {
      try {
        const rider = req.body
        const result = await ridersCollection.insertOne(rider)
        res.send(result)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to insert pending riders" })
      }
    })

    app.patch("/riders/status/:id", verifyToken, verifyRole("admin"), async (req, res) => {
      try {
        const id = req.params.id
        const { status, email } = req.body

        const query = { _id: new ObjectId(id) }
        const updatedDoc = { $set: { status: status } }

        const result = await ridersCollection.updateOne(query, updatedDoc)
        res.send(result)

        if (status === "approved") {
          const filter = { email: email }
          const updatedDoc = {
            $set: {
              role: 'rider'
            }
          }
          const roleResult = await usersCollection.updateOne(filter, updatedDoc)
          res.send(roleResult)
        }
      }
      catch (error) {
        res.status(500).send({ message: "Failed to update the rider status" })
      }
    })

    app.get("/active/riders", verifyToken, verifyRole("admin"), async (req, res) => {
      try {
        const { status, search } = req.query
        let query = {}
        if (status) {
          query.status = status
        }
        if (search) {
          query.name = { $regex: search, $options: "i" }
        }
        const result = await ridersCollection.find(query).toArray()
        res.send(result)
      }
      catch (error) {
        res.status(500).send({ message: "Failed to load the rider" })
      }
    })

    app.patch("/active/riders", verifyToken, verifyRole("admin"), async (req, res) => {
      try {
        const id = req.query.id
        const status = req.body
        const filter = { _id: new ObjectId(id) }
        const updatedDoc = { $set: status }
        const result = await ridersCollection.updateOne(filter, updatedDoc)
        res.send(result)

      }
      catch (error) {
        res.status(500).send({ message: "Failed to deactivate the rider" })
      }
    })

    app.get("/riders", verifyToken, verifyRole("admin"), async (req, res) => {

      const { district } = req.query;

      const query = {};

      if (district) {
        query.district = district;
        query.status = "approved";
      }

      const result = await ridersCollection.find(query).toArray();

      res.send(result);
    });

    app.patch("/assign-rider", verifyToken, verifyRole("admin"), async (req, res) => {
      const { parcelId, riderId, riderName, riderEmail } = req.body

      const parcelUpdate = await parcelsCollection.updateOne(
        { _id: new ObjectId(parcelId) },
        {
          $set: {
            riderId,
            riderName,
            riderEmail,
            deliveryStatus: "rider_assigned",
            assignedAt: new Date().toISOString()
          }
        }
      )

      const riderUpdate = await ridersCollection.updateOne(
        { _id: new ObjectId(riderId) },
        {
          $set: {
            work_status: "in-delivery"
          }
        }
      )
      res.send(parcelUpdate, riderUpdate)
    })

    app.get("/rider/pending-deliveries/:email", verifyToken, verifyRole("rider"), async (req, res) => {
      const email = req.params.email;

      try {

        const query = {
          riderEmail: email,
          deliveryStatus: { $in: ["rider_assigned", "in_transit"] }
        };
        console.log(email)
        const result = await parcelsCollection
          .find(query)
          .sort({ assignedAt: -1 })
          .toArray();

        res.send(result);


      } catch (error) {
        res.status(500).send({ message: "Failed to load deliveries" });
      }
    });

    app.patch("/parcel-delivery-status/:id", verifyToken, verifyRole("rider"), async (req, res) => {
      const id = req.params.id
      const { deliveryStatus } = req.body

      const updateDoc = { deliveryStatus }
      if (deliveryStatus === "in_transit") {
        updateDoc.pickupAt = new Date().toISOString()
      } else if (deliveryStatus === "delivered") {
        updateDoc.deliveredAt = new Date().toISOString()
      }

      const result = await parcelsCollection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: updateDoc
        }
      )
      res.send(result)
    })

    app.get("/parcels/completed/:email", async (req, res) => {
      try {
        const email = req.params.email;

        const query = {
          riderEmail: email,
          deliveryStatus: { $in: ["delivered", "service_center_delivered"] }
        };

        const parcels = await parcelsCollection
          .find(query)
          .sort({ assignedAt: -1 })
          .toArray();

        res.send(parcels);
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Failed to load completed deliveries" });
      }
    });

    app.get("/riders/completed-deliveries/:email", verifyToken, verifyRole("rider"), async (req, res) => {

      const email = req.params.email;

      const query = {
        riderEmail: email,
        deliveryStatus: { $in: ["delivered", "service_center_delivered"] }
      };

      const result = await parcelsCollection.find(query).toArray();

      res.send(result);
    });

    app.patch("/riders/cashout/:id", verifyToken, verifyRole("rider"), async (req, res) => {

      const id = req.params.id;

      const result = await parcelsCollection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            cashoutStatus: "cashed_out",
            cashedOutAt: new Date().toISOString()
          }
        }
      );

      res.send(result);
    });

    app.post("/tracking", verifyToken, async (req, res) => {

      const trackingData = req.body;

      const result = await trackingsCollection.insertOne({
        ...trackingData,
        time: new Date()
      });

      res.send(result);

    });

    app.get("/tracking/:trackingId", verifyToken, verifyRole("rider"), async (req, res) => {

      const trackingId = req.params.trackingId;

      const history = await trackingsCollection
        .find({ trackingId })
        .sort({ time: 1 })
        .toArray();

      res.send(history);

    });

    // Custom Login System
    // ****************************************************//


    // Registration API
    app.post("/auth/register", async (req, res) => {
      const { name, email, password } = req.body

      const existingUser = await usersCollection.findOne({ email })
      if (existingUser) {
        return res.status(400).send({ message: "User already exists" });
      }
      const hashedPassword = await bcrypt.hash(password, 10)

      const newUser = {
        name,
        email,
        password: hashedPassword,
        role: "user",
        createdAt: new Date()
      }
      const result = await usersCollection.insertOne(newUser)
      res.send({ success: true, insertedId: result.insertedId })
    })
    // Login API
    app.post("/auth/login", async (req, res) => {
      const { email, password } = req.body
      const user = await usersCollection.findOne({ email })
      if (!user) {
        return res.status(401).send({ message: "Invalid credentials" });
      }
      const passwordMatch = await bcrypt.compare(password, user.password)

      if (!passwordMatch) {
        return res.status(401).send({ message: "Invalid credentials" });
      }
      const token = jwt.sign(
        {
          email: user.email,
          role: user.role
        },
        process.env.JWT_SECRET,
        { expiresIn: "7d" }
      )
      res.cookie("token", token, {
        httpOnly: true,
        secure: true,
        sameSite: "none"
      })
        .send({
          success: true,
          role: user.role
        })
    })

    // Get User

    app.get("/auth/me", verifyToken, async (req, res) => {
      const user = await usersCollection.findOne({ email: req.user.email }, { projection: { password: 0 } })
      res.send(user)

    })

    // Logout API
    app.post("/auth/logout", async (req, res) => {
      res.clearCookie("token", {
        httpOnly: true,
        secure: true,
        sameSite: "none",
      })
      res.send({ success: true })
    })


    // Connect the client to the server	(optional starting in v4.7)
    await client.connect();
    // Send a ping to confirm a successful connection
    await client.db("admin").command({ ping: 1 });
    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);



app.get("/", (req, res) => {
  res.send("Parcel server is running")
})

app.listen(port, () => {
  console.log(`Parcel server is running on port ${port}`)
})
