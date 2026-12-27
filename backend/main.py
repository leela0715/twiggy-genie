
from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from database import Base, engine, SessionLocal
import models

# Create FastAPI application
app = FastAPI(
    title="Twiggy Genie API",
    description="AI-powered food ordering backend",
    version="1.0.0"
)

# Create database tables
Base.metadata.create_all(bind=engine)

# Configure CORS for React frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Database session dependency
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Insert temporary sample restaurants if database is empty
def seed_restaurants():
    db = SessionLocal()

    try:
        if db.query(models.Restaurant).first() is None:
            sample_restaurants = [
                models.Restaurant(
                    name="Green Bowl",
                    cuisine="South Indian",
                    rating=4.5,
                    delivery_time=25,
                    is_vegetarian=True
                ),
                models.Restaurant(
                    name="Spice Garden",
                    cuisine="North Indian",
                    rating=4.3,
                    delivery_time=30,
                    is_vegetarian=True
                ),
                models.Restaurant(
                    name="Burger House",
                    cuisine="Fast Food",
                    rating=4.1,
                    delivery_time=35,
                    is_vegetarian=False
                )
            ]

            db.add_all(sample_restaurants)
            db.commit()

    finally:
        db.close()


# Seed the database when the application starts
seed_restaurants()


# Home endpoint
@app.get("/")
def home():
    return {
        "message": "Welcome to Twiggy Genie!",
        "status": "running"
    }


# Health-check endpoint
@app.get("/health")
def health():
    return {"status": "healthy"}


# Get all restaurants from SQLite
@app.get("/restaurants")
def get_restaurants(db: Session = Depends(get_db)):
    restaurants = db.query(models.Restaurant).all()

    return [
        {
            "id": restaurant.id,
            "name": restaurant.name,
            "cuisine": restaurant.cuisine,
            "rating": restaurant.rating,
            "delivery_time": restaurant.delivery_time,
            "is_vegetarian": restaurant.is_vegetarian
        }
        for restaurant in restaurants
    ]


# Get one restaurant by ID
@app.get("/restaurants/{restaurant_id}")
def get_restaurant(
    restaurant_id: int,
    db: Session = Depends(get_db)
):
    restaurant = db.query(models.Restaurant).filter(
        models.Restaurant.id == restaurant_id
    ).first()

    if restaurant is None:
        raise HTTPException(
            status_code=404,
            detail="Restaurant not found"
        )

    return {
        "id": restaurant.id,
        "name": restaurant.name,
        "cuisine": restaurant.cuisine,
        "rating": restaurant.rating,
        "delivery_time": restaurant.delivery_time,
        "is_vegetarian": restaurant.is_vegetarian
    }

@app.get("/restaurants/{restaurant_id}/menu")
def get_menu(restaurant_id: int, db: Session = Depends(get_db)):
    restaurant = db.query(models.Restaurant).filter(
        models.Restaurant.id == restaurant_id
    ).first()

    if restaurant is None:
        raise HTTPException(status_code=404, detail="Restaurant not found")

    items = db.query(models.MenuItem).filter(
        models.MenuItem.restaurant_id == restaurant_id
    ).all()

    return [
        {
            "id": item.id,
            "restaurant_id": item.restaurant_id,
            "name": item.name,
            "description": item.description,
            "price": item.price,
            "is_vegetarian": item.is_vegetarian,
            "is_available": item.is_available
        }
        for item in items
    ]


@app.post("/restaurants/{restaurant_id}/menu")
def add_menu_item(restaurant_id: int, item: dict, db: Session = Depends(get_db)):
    restaurant = db.query(models.Restaurant).filter(
        models.Restaurant.id == restaurant_id
    ).first()

    if restaurant is None:
        raise HTTPException(status_code=404, detail="Restaurant not found")

    new_item = models.MenuItem(
        restaurant_id=restaurant_id,
        name=item["name"],
        description=item.get("description", ""),
        price=item["price"],
        is_vegetarian=item.get("is_vegetarian", False)
    )

    db.add(new_item)
    db.commit()
    db.refresh(new_item)

    return {"message": "Menu item added", "id": new_item.id}


from pydantic import BaseModel, Field

class CartRequest(BaseModel):
    menu_item_id: int
    quantity: int = Field(default=1, ge=1)

@app.post("/cart")
def add_to_cart(request: CartRequest, db: Session = Depends(get_db)):
    item = db.query(models.MenuItem).filter(
        models.MenuItem.id == request.menu_item_id,
        models.MenuItem.is_available == True
    ).first()

    if item is None:
        raise HTTPException(status_code=404, detail="Menu item not found")

    cart_item = db.query(models.CartItem).filter(
        models.CartItem.user_id == "demo-user",
        models.CartItem.menu_item_id == request.menu_item_id
    ).first()

    if cart_item:
        cart_item.quantity += request.quantity
    else:
        cart_item = models.CartItem(
            menu_item_id=request.menu_item_id,
            quantity=request.quantity
        )
        db.add(cart_item)

    db.commit()

    return {"message": "Item added to cart", "quantity": cart_item.quantity}


@app.get("/cart")
def view_cart(db: Session = Depends(get_db)):
    items = db.query(models.CartItem).filter(
        models.CartItem.user_id == "demo-user"
    ).all()

    result = []
    total = 0

    for cart_item in items:
        menu_item = db.query(models.MenuItem).filter(
            models.MenuItem.id == cart_item.menu_item_id
        ).first()

        if menu_item:
            subtotal = menu_item.price * cart_item.quantity
            total += subtotal

            result.append({
                "name": menu_item.name,
                "price": menu_item.price,
                "quantity": cart_item.quantity,
                "subtotal": subtotal
            })

    return {"items": result, "total": total}


@app.delete("/cart/{cart_item_id}")
def remove_from_cart(cart_item_id: int, db: Session = Depends(get_db)):
    cart_item = db.query(models.CartItem).filter(
        models.CartItem.id == cart_item_id,
        models.CartItem.user_id == "demo-user"
    ).first()

    if cart_item is None:
        raise HTTPException(status_code=404, detail="Cart item not found")

    db.delete(cart_item)
    db.commit()

    return {"message": "Item removed from cart"}


@app.post("/orders")
def place_order(db: Session = Depends(get_db)):
    cart_items = db.query(models.CartItem).filter(
        models.CartItem.user_id == "demo-user"
    ).all()

    if not cart_items:
        raise HTTPException(status_code=400, detail="Cart is empty")

    total = 0

    for cart_item in cart_items:
        menu_item = db.query(models.MenuItem).filter(
            models.MenuItem.id == cart_item.menu_item_id
        ).first()

        if menu_item:
            total += menu_item.price * cart_item.quantity

    order = models.Order(
        user_id="demo-user",
        total_amount=total,
        status="placed"
    )

    db.add(order)
    db.commit()
    db.refresh(order)

    for cart_item in cart_items:
        db.delete(cart_item)

    db.commit()

    return {
        "message": "Order placed successfully!",
        "order_id": order.id,
        "total_amount": total,
        "status": order.status
    }


@app.get("/orders/{order_id}")
def get_order(order_id: int, db: Session = Depends(get_db)):
    order = db.query(models.Order).filter(
        models.Order.id == order_id,
        models.Order.user_id == "demo-user"
    ).first()

    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    return {
        "order_id": order.id,
        "total_amount": order.total_amount,
        "status": order.status
    }

@app.patch("/orders/{order_id}/status")
def update_order_status(order_id: int, db: Session = Depends(get_db)):
    order = db.query(models.Order).filter(
        models.Order.id == order_id
    ).first()

    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    statuses = ["placed", "preparing", "out_for_delivery", "delivered"]
    current_index = statuses.index(order.status)

    if current_index < len(statuses) - 1:
        order.status = statuses[current_index + 1]

    db.commit()

    return {
        "order_id": order.id,
        "status": order.status
    }

@app.patch("/orders/{order_id}/status")
def update_order_status(order_id: int, db: Session = Depends(get_db)):
    order = db.query(models.Order).filter(
        models.Order.id == order_id
    ).first()

    if order is None:
        raise HTTPException(status_code=404, detail="Order not found")

    statuses = ["placed", "preparing", "out_for_delivery", "delivered"]

    if order.status not in statuses:
        raise HTTPException(status_code=400, detail="Invalid order status")

    current_index = statuses.index(order.status)

    if current_index < len(statuses) - 1:
        order.status = statuses[current_index + 1]

    db.commit()

    return {
        "order_id": order.id,
        "status": order.status
    }
