import os

from fastmcp import FastMCP
from database import SessionLocal
import models

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse


# Create MCP server
mcp = FastMCP("Twiggy Genie")


# TOOL 1: List restaurants
@mcp.tool()
def list_restaurants():
    """Show all available restaurants."""
    db = SessionLocal()
    try:
        restaurants = db.query(models.Restaurant).all()
        return [
            {
                "id": r.id,
                "name": r.name,
                "cuisine": r.cuisine,
                "rating": r.rating
            }
            for r in restaurants
        ]
    finally:
        db.close()


# TOOL 2: Get restaurant menu
@mcp.tool()
def get_menu(restaurant_id: int):
    """Get available menu items for a restaurant."""
    db = SessionLocal()
    try:
        items = db.query(models.MenuItem).filter(
            models.MenuItem.restaurant_id == restaurant_id,
            models.MenuItem.is_available == True
        ).all()

        return [
            {
                "id": item.id,
                "name": item.name,
                "price": item.price,
                "is_vegetarian": item.is_vegetarian
            }
            for item in items
        ]
    finally:
        db.close()


# TOOL 3: Add item to cart
@mcp.tool()
def add_to_cart(menu_item_id: int, quantity: int = 1):
    """Add a menu item to the cart."""
    if quantity < 1:
        return {"error": "Quantity must be at least 1"}

    db = SessionLocal()
    try:
        item = db.query(models.MenuItem).filter(
            models.MenuItem.id == menu_item_id,
            models.MenuItem.is_available == True
        ).first()

        if not item:
            return {"error": "Menu item not found"}

        cart_item = db.query(models.CartItem).filter(
            models.CartItem.user_id == "demo-user",
            models.CartItem.menu_item_id == menu_item_id
        ).first()

        if cart_item:
            cart_item.quantity += quantity
        else:
            cart_item = models.CartItem(
                user_id="demo-user",
                menu_item_id=menu_item_id,
                quantity=quantity
            )
            db.add(cart_item)

        db.commit()

        return {
            "message": "Added to cart",
            "quantity": cart_item.quantity
        }
    finally:
        db.close()


# TOOL 4: View cart
@mcp.tool()
def view_cart():
    """View cart items and total price."""
    db = SessionLocal()
    try:
        cart_items = db.query(models.CartItem).filter(
            models.CartItem.user_id == "demo-user"
        ).all()

        result = []
        total = 0

        for cart in cart_items:
            item = db.query(models.MenuItem).filter(
                models.MenuItem.id == cart.menu_item_id
            ).first()

            if item:
                subtotal = item.price * cart.quantity
                total += subtotal

                result.append({
                    "name": item.name,
                    "quantity": cart.quantity,
                    "subtotal": subtotal
                })

        return {"items": result, "total": total}
    finally:
        db.close()


# TOOL 5: Place order
@mcp.tool()
def place_order():
    """Place an order using the cart."""
    db = SessionLocal()
    try:
        cart_items = db.query(models.CartItem).filter(
            models.CartItem.user_id == "demo-user"
        ).all()

        if not cart_items:
            return {"error": "Cart is empty"}

        total = 0

        for cart in cart_items:
            item = db.query(models.MenuItem).filter(
                models.MenuItem.id == cart.menu_item_id
            ).first()

            if not item or not item.is_available:
                return {"error": "A cart item is unavailable"}

            total += item.price * cart.quantity

        order = models.Order(
            user_id="demo-user",
            total_amount=total,
            status="placed"
        )

        db.add(order)

        for cart in cart_items:
            db.delete(cart)

        db.commit()
        db.refresh(order)

        return {
            "message": "Order placed successfully",
            "order_id": order.id,
            "total": total,
            "status": order.status
        }
    finally:
        db.close()


# TOOL 6: Get order status
@mcp.tool()
def get_order_status(order_id: int):
    """Check the status of an order."""
    db = SessionLocal()
    try:
        order = db.query(models.Order).filter(
            models.Order.id == order_id,
            models.Order.user_id == "demo-user"
        ).first()

        if not order:
            return {"error": "Order not found"}

        return {
            "order_id": order.id,
            "status": order.status,
            "total": order.total_amount
        }
    finally:
        db.close()


# Authentication middleware
class BearerAuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        # Allow CORS preflight requests through
        if request.method == "OPTIONS":
            return await call_next(request)

        expected_token = os.environ.get("TWIGGY_MCP_TOKEN")

        if not expected_token:
            return JSONResponse(
                {"error": "Server token not configured"},
                status_code=500
            )

        if request.headers.get("authorization") != f"Bearer {expected_token}":
            return JSONResponse(
                {"error": "Unauthorized"},
                status_code=401
            )

        return await call_next(request)


# Create Streamable HTTP application
app = mcp.http_app(
    path="/",
    transport="streamable-http",
    stateless_http=True,
    json_response=True
)

# Authentication
app.add_middleware(BearerAuthMiddleware)

# CORS - allow deployed frontend and local development
# Add AFTER authentication so CORS handles preflight requests first.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://twiggy-genie-frontend-90f3.onrender.com",
        "http://localhost:5173"
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "Mcp-Session-Id",
        "Mcp-Protocol-Version"
    ]
)