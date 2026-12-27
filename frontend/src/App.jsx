import { useState, useEffect } from 'react'

const MCP_URL = import.meta.env.VITE_MCP_URL
const MCP_TOKEN = import.meta.env.VITE_MCP_TOKEN

function App() {
  const [restaurants, setRestaurants] = useState([])
  const [selectedRestaurant, setSelectedRestaurant] = useState(null)
  const [menu, setMenu] = useState([])
  const [cart, setCart] = useState({ items: [], total: 0 })
  const [messages, setMessages] = useState([
    {
      role: 'genie',
      text: "Hey there! 🌿 I'm Twiggy Genie. I can help you discover restaurants, explore menus, and place orders. What are you craving today?",
    },
  ])
  const [input, setInput] = useState('')
  const [activity, setActivity] = useState([])
  const [loading, setLoading] = useState(false)
  const [orderInfo, setOrderInfo] = useState(null)

  function logActivity(name, status = 'Completed') {
    setActivity(previous => [
      { name, status, time: new Date().toLocaleTimeString() },
      ...previous,
    ].slice(0, 8))
  }

  async function callMcpTool(name, args = {}) {
    if (!MCP_URL || !MCP_TOKEN) {
      throw new Error('MCP URL or token is missing from frontend environment variables.')
    }

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${MCP_TOKEN}`,
    }

    const initialize = await fetch(MCP_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'twiggy-web', version: '1.0' },
        },
      }),
    })

    if (!initialize.ok) {
      throw new Error(`MCP initialization failed: ${initialize.status} ${await initialize.text()}`)
    }

    const initResult = await initialize.json()

    if (initResult.error) {
      throw new Error(initResult.error.message || 'MCP initialization failed')
    }

    const toolHeaders = {
      ...headers,
      'MCP-Protocol-Version': initResult.result?.protocolVersion || '2025-03-26',
    }

    const sessionId = initialize.headers.get('Mcp-Session-Id')
    if (sessionId) {
      toolHeaders['Mcp-Session-Id'] = sessionId
    }

    const response = await fetch(MCP_URL, {
      method: 'POST',
      headers: toolHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    })

    if (!response.ok) {
      throw new Error(`MCP request failed: ${response.status} ${await response.text()}`)
    }

    const result = await response.json()

    if (result.error) {
      throw new Error(result.error.message || 'MCP tool failed')
    }

    if (result.result?.isError) {
      throw new Error(result.result.content?.[0]?.text || 'MCP tool failed')
    }

    const structured = result.result?.structuredContent
    if (structured) return structured

    const text = result.result?.content?.find(item => item.type === 'text')?.text

    if (!text) return result.result

    try {
      return JSON.parse(text)
    } catch {
      return { message: text }
    }
  }

  async function runTool(name, args = {}) {
    logActivity(name, 'Running')
    try {
      const result = await callMcpTool(name, args)
      logActivity(name, 'Completed')
      return result
    } catch (error) {
      logActivity(name, 'Failed')
      throw error
    }
  }

  async function loadRestaurants() {
    const data = await runTool('list_restaurants')
    const list = Array.isArray(data) ? data : data.restaurants || []
    setRestaurants(list)
    return list
  }

  async function loadMenu(restaurant) {
    setSelectedRestaurant(restaurant)
    const data = await runTool('get_menu', {
      restaurant_id: restaurant.id,
    })
    const list = Array.isArray(data) ? data : data.items || []
    setMenu(list)
    return list
  }

  async function loadCart() {
    const data = await runTool('view_cart')
    const items = Array.isArray(data) ? data : data.items || []
    const total = data.total ?? items.reduce(
      (sum, item) => sum + Number(item.subtotal || item.price || 0),
      0
    )
    setCart({ items, total })
    return { items, total }
  }

  async function addItem(item) {
    await runTool('add_to_cart', {
      menu_item_id: item.id,
      quantity: 1,
    })
    await loadCart()
    return true
  }

  async function placeOrder() {
    const data = await runTool('place_order')
    if (data.error) throw new Error(data.error)
    setOrderInfo(data)
    await loadCart()
    return data
  }

  async function handleSend(event) {
    event.preventDefault()
    const message = input.trim()
    if (!message || loading) return

    setMessages(previous => [...previous, { role: 'user', text: message }])
    setInput('')
    setLoading(true)

    const lower = message.toLowerCase()

    try {
      let reply = ''

      if (
        lower.includes('restaurant') ||
        lower.includes('food') ||
        lower.includes('hungry') ||
        lower.includes('show') ||
        lower.includes('browse')
      ) {
        const data = await loadRestaurants()
        reply = data.length
          ? `I found ${data.length} restaurants! Choose one from the restaurant list to explore its menu. 🌱`
          : 'I could not find any restaurants.'
      } else if (
        lower.includes('menu') ||
        lower.includes('items') ||
        lower.includes('dishes')
      ) {
        if (!selectedRestaurant) {
          reply = 'First choose a restaurant from the restaurant list.'
        } else {
          await loadMenu(selectedRestaurant)
          reply = `Here are the available dishes at ${selectedRestaurant.name}!`
        }
      } else if (lower.includes('cart') || lower.includes('basket')) {
        const data = await loadCart()
        reply = data.items.length
          ? `Your cart has ${data.items.length} item entries. Total: ₹${Number(data.total).toFixed(2)}.`
          : 'Your cart is currently empty. Explore a menu and add something delicious!'
      } else if (lower.includes('status') && orderInfo?.order_id) {
        const data = await runTool('get_order_status', {
          order_id: orderInfo.order_id,
        })
        reply = `Your order status: ${data.status || data.message || JSON.stringify(data)}`
      } else if (
        lower.includes('order') ||
        lower.includes('checkout') ||
        lower.includes('place')
      ) {
        const data = await placeOrder()
        reply = `Your order has been placed! 🎉 Order ID: ${data.order_id}. Total: ₹${data.total}.`
      } else if (lower.includes('hello') || lower.includes('hi')) {
        reply = 'Hello! 🌿 Ready to discover something delicious? Ask me to show restaurants!'
      } else {
        reply = "I can help you find restaurants, explore menus, add items to your cart, and place orders. Try 'Show restaurants' or 'View my cart'."
      }

      setMessages(previous => [...previous, { role: 'genie', text: reply }])
    } catch (error) {
      setMessages(previous => [
        ...previous,
        {
          role: 'genie',
          text: `I couldn't complete that request: ${error.message}`,
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadRestaurants().catch(error => console.error('Restaurant loading:', error))
    loadCart().catch(error => console.error('Cart loading:', error))
  }, [])

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">🌿</div>
          <div>
            <h1>Twiggy Genie</h1>
            <p>Your intelligent food companion</p>
          </div>
        </div>
        <div className="online-status">
          <span className="status-dot"></span>
          Genie online
        </div>
      </header>

      <section className="welcome-banner">
        <div>
          <span className="eyebrow">YOUR PERSONAL FOOD ASSISTANT</span>
          <h2>Good food. Great mood.</h2>
          <p>Discover restaurants, explore menus, and order your favourites.</p>
        </div>
        <div className="banner-illustration">🥗</div>
      </section>

      <section className="dashboard">
        <div className="main-column">
          <section className="panel chat-panel">
            <div className="panel-heading">
              <div>
                <span className="section-label">AI ASSISTANT</span>
                <h2>Chat with Genie</h2>
              </div>
              <span className="online-status small">
                <span className="status-dot"></span> Active
              </span>
            </div>

            <div className="chat-messages">
              {messages.map((message, index) => (
                <div
                  key={index}
                  className={`message-row ${message.role === 'user' ? 'user-row' : ''}`}
                >
                  {message.role === 'genie' && <div className="avatar">🌿</div>}
                  <div className={`message ${message.role}`}>
                    {message.text}
                  </div>
                  {message.role === 'user' && (
                    <div className="avatar user-avatar">You</div>
                  )}
                </div>
              ))}
              {loading && (
                <div className="message-row">
                  <div className="avatar">🌿</div>
                  <div className="message genie typing">Genie is working...</div>
                </div>
              )}
            </div>

            <form className="chat-input" onSubmit={handleSend}>
              <input
                value={input}
                onChange={event => setInput(event.target.value)}
                placeholder="Ask Genie anything about food..."
              />
              <button type="submit" disabled={loading || !input.trim()}>
                Send ↗
              </button>
            </form>

            <div className="suggestions">
              <button type="button" onClick={() => setInput('Show restaurants')}>🍽️ Restaurants</button>
              <button type="button" onClick={() => setInput('Show menu')}>📖 Show menu</button>
              <button type="button" onClick={() => setInput('View my cart')}>🛒 My cart</button>
            </div>
          </section>

          <section className="panel restaurant-panel">
            <div className="panel-heading">
              <div>
                <span className="section-label">DISCOVER</span>
                <h2>Restaurants</h2>
              </div>
              <button className="text-button" onClick={() => loadRestaurants().catch(console.error)}>
                Refresh ↻
              </button>
            </div>

            {restaurants.length === 0 ? (
              <p className="empty-state">No restaurants found. Check your MCP connection.</p>
            ) : (
              <div className="restaurant-grid">
                {restaurants.map(restaurant => (
                  <button
                    className={`restaurant-card ${selectedRestaurant?.id === restaurant.id ? 'selected' : ''}`}
                    key={restaurant.id}
                    onClick={() => loadMenu(restaurant).catch(error => alert(error.message))}
                  >
                    <div className="restaurant-emoji">🍴</div>
                    <div>
                      <h3>{restaurant.name}</h3>
                      <p>{restaurant.cuisine || 'Restaurant'}</p>
                      <span>⭐ {restaurant.rating ?? 'New'}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selectedRestaurant && (
            <section className="panel menu-panel">
              <div className="panel-heading">
                <div>
                  <span className="section-label">EXPLORE MENU</span>
                  <h2>{selectedRestaurant.name}</h2>
                </div>
                <span className="menu-count">{menu.length} items</span>
              </div>
              {menu.length === 0 ? (
                <p className="empty-state">No menu items available for this restaurant.</p>
              ) : (
                <div className="menu-list">
                  {menu.map(item => (
                    <div className="menu-item" key={item.id}>
                      <div className="food-icon">🥘</div>
                      <div className="menu-details">
                        <h3>{item.name}</h3>
                        <p>{item.is_vegetarian ? '🌱 Vegetarian' : 'Menu item'}</p>
                      </div>
                      <strong>₹{Number(item.price).toFixed(2)}</strong>
                      <button
                        className="add-button"
                        onClick={() => addItem(item).catch(error => alert(error.message))}
                      >
                        + Add
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        <aside className="side-column">
          <section className="panel cart-panel">
            <div className="panel-heading">
              <div>
                <span className="section-label">YOUR SELECTION</span>
                <h2>🛒 Live Cart</h2>
              </div>
              <span className="count-badge">{cart.items.length}</span>
            </div>

            {cart.items.length === 0 ? (
              <div className="cart-empty">
                <span>🛍️</span>
                <p>Your cart is waiting!</p>
                <small>Add dishes from a restaurant menu.</small>
              </div>
            ) : (
              <div className="cart-list">
                {cart.items.map((item, index) => (
                  <div className="cart-item" key={item.id ?? index}>
                    <div>
                      <h4>{item.name || item.menu_item_name || 'Menu item'}</h4>
                      <p>Quantity: {item.quantity ?? 1}</p>
                    </div>
                    <strong>₹{Number(item.subtotal ?? item.price ?? 0).toFixed(2)}</strong>
                  </div>
                ))}
              </div>
            )}

            <div className="cart-total">
              <span>Total</span>
              <strong>₹{Number(cart.total).toFixed(2)}</strong>
            </div>

            <button
              className="checkout-button"
              disabled={cart.items.length === 0 || loading}
              onClick={async () => {
                setLoading(true)
                try {
                  const data = await placeOrder()
                  setMessages(previous => [
                    ...previous,
                    {
                      role: 'genie',
                      text: `Order placed successfully! 🎉 Your order ID is ${data.order_id}.`,
                    },
                  ])
                } catch (error) {
                  setMessages(previous => [
                    ...previous,
                    { role: 'genie', text: error.message },
                  ])
                } finally {
                  setLoading(false)
                }
              }}
            >
              Place order →
            </button>

            {orderInfo?.order_id && (
              <p className="order-success">Order #{orderInfo.order_id} placed!</p>
            )}
          </section>

          <section className="panel activity-panel">
            <div className="panel-heading">
              <div>
                <span className="section-label">MCP CONNECTION</span>
                <h2>⚙️ Tool Activity</h2>
              </div>
            </div>
            <p className="activity-description">
              Actual MCP tools called by Twiggy Genie.
            </p>
            {activity.length === 0 ? (
              <p className="empty-state">Waiting for activity...</p>
            ) : (
              <div className="activity-list">
                {activity.map((item, index) => (
                  <div className="activity-item" key={`${item.name}-${index}`}>
                    <span className={`activity-dot ${item.status === 'Failed' ? 'failed' : ''}`}></span>
                    <div>
                      <strong>{item.name}</strong>
                      <small>{item.time}</small>
                    </div>
                    <span className="activity-status">{item.status}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="tip-card">
            <span>💡</span>
            <div>
              <strong>Genie's tip</strong>
              <p>Choose a restaurant to see its menu and add your favourite dishes!</p>
            </div>
          </section>
        </aside>
      </section>

      <footer>
        <span>🌿 Twiggy Genie</span>
        <span>Built with React + FastAPI + MCP</span>
      </footer>
    </main>
  )
}

export default App