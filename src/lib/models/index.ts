import {getOne, executeSingle, executeQuery, withTransaction} from '../mysql/connection';
import type { RowDataPacket } from 'mysql2/promise';
import { getInvoiceTotals } from '@/lib/invoice-payments';
import { generateProductSlug } from '@/lib/utils/slug';
import { normalizePalletPricing, type PalletPricingConfig } from '@/lib/utils/pallet';
import { cleanPhoneNumber, isValidPhoneNumber } from '@/lib/utils/phone';

// Contact model
export interface Contact {
	id: string;
	name: string;
	email: string;
	phone: string;
	phone_digits?: string | null;
	address: string;
	city: string;
	state: string;
	zip: string;
	latitude?: number | null;
	longitude?: number | null;
	notes?: string;
	user_id?: string;
	/**
	 * Optional role of the associated user account (from roles.name), if any.
	 * This is populated for list views that join contacts with users/profiles/roles.
	 */
	user_role?: string | null;
	facebook_user_id?: string;
	created_at: string;
	updated_at: string;
}

// Facebook Conversation model
export interface FacebookConversation {
  id: string;
  contact_id: string;
  facebook_user_id: string;
  facebook_page_id: string;
  conversation_id: string;
  user_name: string;
  user_profile_pic?: string;
  last_message_time: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

// Facebook Message model
export interface FacebookMessage {
  id: string;
  conversation_id: string;
  facebook_message_id: string;
  sender_id: string;
  recipient_id: string;
  message_text?: string;
  message_type: 'text' | 'image' | 'file' | 'sticker' | 'quick_reply' | 'postback';
  attachments?: any;
  is_from_page: boolean;
  timestamp: number;
  created_at: string;
}

// Email Communication model
export interface EmailCommunication {
  id: string;
  contact_id: string;
  direction: 'inbound' | 'outbound';
  from_email: string;
  to_email: string;
  cc_emails?: string[];
  bcc_emails?: string[];
  subject?: string;
  body_text?: string;
  body_html?: string;
  message_id?: string;
  thread_id?: string;
  status: 'sent' | 'delivered' | 'failed' | 'bounced' | 'opened' | 'clicked';
  sent_at: string;
  created_at: string;
  updated_at: string;
}

// SMS Communication model
export interface SMSCommunication {
  id: string;
  contact_id: string;
  direction: 'inbound' | 'outbound';
  from_phone: string;
  to_phone: string;
  message_text: string;
  status: 'sent' | 'delivered' | 'failed' | 'undelivered';
  provider?: string;
  provider_message_id?: string;
  sent_at: string;
  created_at: string;
  updated_at: string;
}

// Combined Communication History item
export interface CommunicationHistoryItem {
  id: string;
  type: 'facebook' | 'email' | 'sms';
  contact_id: string;
  direction: 'inbound' | 'outbound';
  content: string;
  subject?: string;
  timestamp: string;
  status?: string;
  metadata?: any;
}

export const ContactModel = {
  async getAll(limit = 50, offset = 0): Promise<Contact[]> {
	    return executeQuery<Contact>(
	      `SELECT c.*, r.name as user_role
	       FROM contacts c
	       LEFT JOIN users u ON c.user_id = u.id
	       LEFT JOIN profiles p ON u.id = p.id
	       LEFT JOIN roles r ON p.role_id = r.id
	       ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
	      [limit, offset]
	    );
  },

  async getById(_id: string): Promise<Contact | null> {
    return getOne<Contact>('SELECT * FROM contacts WHERE id = ?', [_id]);
  },

  async getByEmail(email: string): Promise<Contact | null> {
    return getOne<Contact>('SELECT * FROM contacts WHERE email = ?', [email]);
  },

  async create(data: Omit<Contact, 'id' | 'updated_at'> & { created_at?: string }): Promise<string> {
    const { created_at, ...contactData } = data;

    const phoneDigits = contactData.phone
      ? cleanPhoneNumber(contactData.phone)
      : null;

    const lat = contactData.latitude ?? null;
    const lng = contactData.longitude ?? null;
    if (created_at) {
      // Insert with custom created_at
      await executeSingle(
        'INSERT INTO contacts (name, email, phone, phone_digits, address, city, state, zip, latitude, longitude, notes, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          contactData.name,
          contactData.email || '',
          contactData.phone || '',
          phoneDigits,
          contactData.address || '',
          contactData.city || '',
          contactData.state || '',
          contactData.zip || '',
          lat,
          lng,
          contactData.notes || null,
          contactData.user_id || null,
          created_at,
        ]
      );
    } else {
      // Insert with default created_at (current timestamp)
      await executeSingle(
        'INSERT INTO contacts (name, email, phone, phone_digits, address, city, state, zip, latitude, longitude, notes, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          contactData.name,
          contactData.email || '',
          contactData.phone || '',
          phoneDigits,
          contactData.address || '',
          contactData.city || '',
          contactData.state || '',
          contactData.zip || '',
          lat,
          lng,
          contactData.notes || null,
          contactData.user_id || null,
        ]
      );
    }

    const contact = await getOne<{ id: string }>(
      'SELECT id FROM contacts WHERE name = ? AND email = ? ORDER BY created_at DESC LIMIT 1',
      [contactData.name, contactData.email || '']
    );
    return contact!.id;
  },

  async update(_id: string, _data: Partial<Omit<Contact, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    const phoneDigits = _data.phone !== undefined
      ? (_data.phone ? cleanPhoneNumber(_data.phone) : null)
      : undefined;

    if (_data.name !== undefined) { fields.push('name = ? '); values.push(_data.name); }
    if (_data.email !== undefined) { fields.push('email = ? '); values.push(_data.email); }
    if (_data.phone !== undefined) { fields.push('phone = ? '); values.push(_data.phone); }
    if (phoneDigits !== undefined) { fields.push('phone_digits = ? '); values.push(phoneDigits); }
    if (_data.address !== undefined) { fields.push('address = ? '); values.push(_data.address); }
    if (_data.city !== undefined) { fields.push('city = ? '); values.push(_data.city); }
    if (_data.state !== undefined) { fields.push('state = ?'); values.push(_data.state); }
    if (_data.zip !== undefined) { fields.push('zip = ? '); values.push(_data.zip); }
    if (_data.latitude !== undefined) { fields.push('latitude = ? '); values.push(_data.latitude); }
    if (_data.longitude !== undefined) { fields.push('longitude = ? '); values.push(_data.longitude); }
    if (_data.notes !== undefined) { fields.push('notes = ? '); values.push(_data.notes); }
    if (_data.user_id !== undefined) { fields.push('user_id = ? '); values.push(_data.user_id); }
    if (_data.facebook_user_id !== undefined) { fields.push('facebook_user_id = ? '); values.push(_data.facebook_user_id); }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE contacts SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  // Special update method for merge operations that allows updating created_at
  async updateForMerge(_id: string, _data: Partial<Omit<Contact, 'id' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    const phoneDigits = _data.phone !== undefined
      ? (_data.phone ? cleanPhoneNumber(_data.phone) : null)
      : undefined;

    if (_data.name !== undefined) { fields.push('name = ? '); values.push(_data.name); }
    if (_data.email !== undefined) { fields.push('email = ? '); values.push(_data.email); }
    if (_data.phone !== undefined) { fields.push('phone = ? '); values.push(_data.phone); }
    if (phoneDigits !== undefined) { fields.push('phone_digits = ? '); values.push(phoneDigits); }
    if (_data.address !== undefined) { fields.push('address = ? '); values.push(_data.address); }
    if (_data.city !== undefined) { fields.push('city = ? '); values.push(_data.city); }
    if (_data.state !== undefined) { fields.push('state = ?'); values.push(_data.state); }
    if (_data.zip !== undefined) { fields.push('zip = ? '); values.push(_data.zip); }
    if (_data.latitude !== undefined) { fields.push('latitude = ? '); values.push(_data.latitude); }
    if (_data.longitude !== undefined) { fields.push('longitude = ? '); values.push(_data.longitude); }
    if (_data.notes !== undefined) { fields.push('notes = ? '); values.push(_data.notes); }
    if (_data.user_id !== undefined) { fields.push('user_id = ? '); values.push(_data.user_id); }
    if (_data.created_at !== undefined) { fields.push('created_at = ? '); values.push(_data.created_at); }

    if (fields.length === 0) return;

    const query = `UPDATE contacts SET ${fields.join(', ')} WHERE id = ?`;
    values.push(_id);



    await executeSingle(query, values);
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM contacts WHERE id = ? ', [_id]);
  },

  async deleteAll(): Promise<number> {
    const countResult = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM contacts');
    const count = countResult?.count || 0;

    if (count > 0) {
      await executeSingle('DELETE FROM contacts');
    }

    return count;
  },

  async search(query: string, limit = 50, offset = 0): Promise<Contact[]> {
    const searchTerm = `%${query}%`;
    return executeQuery<Contact>(
      `SELECT * FROM contacts
       WHERE name LIKE ? OR email LIKE ? OR phone LIKE ? OR notes LIKE ? OR city LIKE ? OR state LIKE ? OR zip LIKE ?
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      [searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, limit, offset]
    );
  },

  async getCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM contacts');
    return result?.count || 0;
  },

  async linkUserByEmailAndPhone(params: {
    userId: string;
    email?: string | null;
    phone?: string | null;
  }): Promise<void> {
    const { userId, email, phone } = params;

    if (!email && !phone) {
      return;
    }

    let matchedContactId: string | null = null;

    // Try to match by email first
    if (email) {
      const emailMatches = await executeQuery<{ id: string }>(
        'SELECT id FROM contacts WHERE email = ? AND user_id IS NULL',
        [email]
      );

      if (emailMatches.length === 1) {
        matchedContactId = emailMatches[0].id;
      }
    }

    // If no unique email match, try phone_digits
    if (!matchedContactId && phone && isValidPhoneNumber(phone)) {
      const phoneDigits = cleanPhoneNumber(phone);

      if (phoneDigits) {
        const phoneMatches = await executeQuery<{ id: string }>(
          'SELECT id FROM contacts WHERE phone_digits = ? AND user_id IS NULL',
          [phoneDigits]
        );

        if (phoneMatches.length === 1) {
          matchedContactId = phoneMatches[0].id;
        }
      }
    }

    if (matchedContactId) {
      await executeSingle('UPDATE contacts SET user_id = ? WHERE id = ?', [userId, matchedContactId]);
    }
  },

  async getCountWithEmail(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM contacts WHERE email IS NOT NULL AND email != ""');
    return result?.count || 0;
  },

  async getCountWithPhone(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM contacts WHERE phone IS NOT NULL AND phone != ""');
    return result?.count || 0;
  },

  async getSearchCount(query: string): Promise<number> {
    const searchTerm = `%${query}%`;
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM contacts WHERE name LIKE ? OR email LIKE ? OR phone LIKE ? OR notes LIKE ? OR city LIKE ? OR state LIKE ? OR zip LIKE ?',
      [searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm]
    );
    return result?.count || 0;
  },

  async getWithFilters(filters: {
    search?: string;
    city?: string;
    state?: string;
    zip?: string;
  }, limit = 50, offset = 0): Promise<Contact[]> {
    let whereClause = '';
    const params: any[] = [];

    const conditions: string[] = [];

	    if (filters.search) {
	      const searchTerm = `%${filters.search}%`;
	      conditions.push('(c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.notes LIKE ? OR c.city LIKE ? OR c.state LIKE ? OR c.zip LIKE ?)');
	      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
	    }

	    if (filters.city) {
	      const cityTerm = `%${filters.city}%`;
	      conditions.push('c.city LIKE ?');
	      params.push(cityTerm);
	    }

	    if (filters.state) {
	      const stateTerm = `%${filters.state}%`;
	      conditions.push('c.state LIKE ?');
	      params.push(stateTerm);
	    }

	    if (filters.zip) {
	      const zipTerm = `%${filters.zip}%`;
	      conditions.push('c.zip LIKE ?');
	      params.push(zipTerm);
	    }

	    if (conditions.length > 0) {
	      whereClause = 'WHERE ' + conditions.join(' AND ');
	    }

	    params.push(limit, offset);

	    return executeQuery<Contact>(
	      `SELECT c.*, r.name as user_role
	       FROM contacts c
	       LEFT JOIN users u ON c.user_id = u.id
	       LEFT JOIN profiles p ON u.id = p.id
	       LEFT JOIN roles r ON p.role_id = r.id
	       ${whereClause}
	       ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
	      params
	    );
  },

  async getFilteredCount(filters: {
    search?: string;
    city?: string;
    state?: string;
    zip?: string;
  }): Promise<number> {
    let whereClause = '';
    const params: any[] = [];

    const conditions: string[] = [];

	    if (filters.search) {
	      const searchTerm = `%${filters.search}%`;
	      conditions.push('(c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.notes LIKE ? OR c.city LIKE ? OR c.state LIKE ? OR c.zip LIKE ?)');
	      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
	    }

	    if (filters.city) {
	      const cityTerm = `%${filters.city}%`;
	      conditions.push('c.city LIKE ?');
	      params.push(cityTerm);
	    }

	    if (filters.state) {
	      const stateTerm = `%${filters.state}%`;
	      conditions.push('c.state LIKE ?');
	      params.push(stateTerm);
	    }

	    if (filters.zip) {
	      const zipTerm = `%${filters.zip}%`;
	      conditions.push('c.zip LIKE ?');
	      params.push(zipTerm);
	    }

	    if (conditions.length > 0) {
	      whereClause = 'WHERE ' + conditions.join(' AND ');
	    }

	    const result = await getOne<{ count: number }>(
	      `SELECT COUNT(*) as count FROM contacts c ${whereClause}`,
	      params
	    );
    return result?.count || 0;
  },

  async getByFacebookUserId(facebookUserId: string): Promise<Contact | null> {
    return getOne<Contact>('SELECT * FROM contacts WHERE facebook_user_id = ?', [facebookUserId]);
  },

  async createFromFacebook(data: {
    name: string;
    facebook_user_id: string;
    email?: string;
    notes?: string;
  }): Promise<string> {
    await executeSingle(
      'INSERT INTO contacts (name, email, phone, phone_digits, address, city, state, zip, notes, facebook_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.name, data.email || '', '', null, '', '', '', '', data.notes || null, data.facebook_user_id]
    );

    const contact = await getOne<{ id: string }>(
      'SELECT id FROM contacts WHERE facebook_user_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.facebook_user_id]
    );
    return contact!.id;
  }
};

// Facebook Conversation model
export const FacebookConversationModel = {
  async getAll(limit = 50, offset = 0): Promise<FacebookConversation[]> {
    return executeQuery<FacebookConversation>(
      'SELECT * FROM facebook_conversations ORDER BY last_message_time DESC LIMIT ? OFFSET ?',
      [limit, offset]
    );
  },

  async getById(id: string): Promise<FacebookConversation | null> {
    return getOne<FacebookConversation>('SELECT * FROM facebook_conversations WHERE id = ?', [id]);
  },

  async getByContactId(contactId: string): Promise<FacebookConversation | null> {
    return getOne<FacebookConversation>('SELECT * FROM facebook_conversations WHERE contact_id = ?', [contactId]);
  },

  async getByFacebookUserId(facebookUserId: string): Promise<FacebookConversation | null> {
    return getOne<FacebookConversation>('SELECT * FROM facebook_conversations WHERE facebook_user_id = ?', [facebookUserId]);
  },

  async create(data: Omit<FacebookConversation, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    // Convert ISO string to MySQL datetime format
    const mysqlDateTime = new Date(data.last_message_time).toISOString().slice(0, 19).replace('T', ' ');

    await executeSingle(
      'INSERT INTO facebook_conversations (contact_id, facebook_user_id, facebook_page_id, conversation_id, user_name, user_profile_pic, last_message_time, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [data.contact_id, data.facebook_user_id, data.facebook_page_id, data.conversation_id, data.user_name, data.user_profile_pic || null, mysqlDateTime, data.is_active]
    );

    const conversation = await getOne<{ id: string }>(
      'SELECT id FROM facebook_conversations WHERE facebook_user_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.facebook_user_id]
    );
    return conversation!.id;
  },

  async updateLastMessageTime(id: string, timestamp: string): Promise<void> {
    // Convert ISO string to MySQL datetime format
    const mysqlDateTime = new Date(timestamp).toISOString().slice(0, 19).replace('T', ' ');

    await executeSingle(
      'UPDATE facebook_conversations SET last_message_time = ? WHERE id = ?',
      [mysqlDateTime, id]
    );
  },

  async getWithContactInfo(limit = 50, offset = 0): Promise<Array<FacebookConversation & { contact_name: string }>> {
    return executeQuery<FacebookConversation & { contact_name: string }>(
      `SELECT fc.*, c.name as contact_name
       FROM facebook_conversations fc
       LEFT JOIN contacts c ON fc.contact_id = c.id
       ORDER BY fc.last_message_time DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  }
};

// Facebook Message model
export const FacebookMessageModel = {
  async getByConversationId(conversationId: string, limit = 50, offset = 0): Promise<FacebookMessage[]> {
    return executeQuery<FacebookMessage>(
      'SELECT * FROM facebook_messages WHERE conversation_id = ? ORDER BY timestamp DESC LIMIT ? OFFSET ?',
      [conversationId, limit, offset]
    );
  },

  async getById(id: string): Promise<FacebookMessage | null> {
    return getOne<FacebookMessage>('SELECT * FROM facebook_messages WHERE id = ?', [id]);
  },

  async getByFacebookMessageId(facebookMessageId: string): Promise<FacebookMessage | null> {
    return getOne<FacebookMessage>('SELECT * FROM facebook_messages WHERE facebook_message_id = ?', [facebookMessageId]);
  },

  async create(data: Omit<FacebookMessage, 'id' | 'created_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO facebook_messages (conversation_id, facebook_message_id, sender_id, recipient_id, message_text, message_type, attachments, is_from_page, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.conversation_id, data.facebook_message_id, data.sender_id, data.recipient_id, data.message_text || null, data.message_type, JSON.stringify(data.attachments) || null, data.is_from_page, data.timestamp]
    );

    const message = await getOne<{ id: string }>(
      'SELECT id FROM facebook_messages WHERE facebook_message_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.facebook_message_id]
    );
    return message!.id;
  },

  async getRecentByConversationId(conversationId: string, limit = 10): Promise<FacebookMessage[]> {
    return executeQuery<FacebookMessage>(
      'SELECT * FROM facebook_messages WHERE conversation_id = ? ORDER BY timestamp ASC LIMIT ?',
      [conversationId, limit]
    );
  }
};

// Product Category model
export interface ProductCategory {
  id: string;
  name: string;
  description?: string;
  slug: string;
  parent_id?: string;
  created_at: string;
  updated_at: string;
}

export const ProductCategoryModel = {
  async getAll(): Promise<ProductCategory[]> {
    return executeQuery<ProductCategory>(
      'SELECT * FROM product_categories ORDER BY name'
    );
  },

  async getById(id: string): Promise<ProductCategory | null> {
    return getOne<ProductCategory>('SELECT * FROM product_categories WHERE id = ?', [id]);
  },

  async create(data: Omit<ProductCategory, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    // Generate slug from name if not provided
    const slug = data.slug || data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    await executeSingle(
      'INSERT INTO product_categories (name, description, slug, parent_id) VALUES (?, ?, ?, ?)',
      [data.name, data.description || null, slug, data.parent_id || null]
    );

    const category = await getOne<{ id: string }>(
      'SELECT id FROM product_categories WHERE slug = ? ORDER BY created_at DESC LIMIT 1',
      [slug]
    );
    return category!.id;
  },

  async update(id: string, data: Partial<Omit<ProductCategory, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const updates: string[] = [];
    const values: any[] = [];

    if (data.name !== undefined) {
      updates.push('name = ?');
      values.push(data.name);
    }
    if (data.description !== undefined) {
      updates.push('description = ?');
      values.push(data.description);
    }
    if (data.slug !== undefined) {
      updates.push('slug = ?');
      values.push(data.slug);
    }
    if (data.parent_id !== undefined) {
      updates.push('parent_id = ?');
      values.push(data.parent_id);
    }

    if (updates.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE product_categories SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    // Check if category is being used by products
    const productCount = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE category_id = ?',
      [id]
    );

    if (productCount && productCount.count > 0) {
      throw new Error(`Cannot delete category: ${productCount.count} products are using this category`);
    }

    // Check if category has subcategories
    const subcategoryCount = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM product_categories WHERE parent_id = ?',
      [id]
    );

    if (subcategoryCount && subcategoryCount.count > 0) {
      throw new Error(`Cannot delete category: ${subcategoryCount.count} subcategories exist`);
    }

    await executeSingle('DELETE FROM product_categories WHERE id = ?', [id]);
  },

  async getUsageStats(): Promise<(ProductCategory & { product_count: number })[]> {
    return executeQuery<ProductCategory & { product_count: number }>(
      `SELECT pc.*, COALESCE(p.product_count, 0) as product_count
       FROM product_categories pc
       LEFT JOIN (
         SELECT category_id, COUNT(*) as product_count
         FROM products
         WHERE category_id IS NOT NULL
         GROUP BY category_id
       ) p ON pc.id = p.category_id
       ORDER BY pc.name`
    );
  },

  async getBySlug(slug: string): Promise<ProductCategory | null> {
    return getOne<ProductCategory>('SELECT * FROM product_categories WHERE slug = ?', [slug]);
  }
};

// Shipping method types
export interface ShippingMethod {
  type: 'free' | 'fixed' | 'calculated_distance' | 'freight' | 'api_calculated' | 'local_pickup';
  name: string;
  description?: string;
  cost?: number; // For fixed amount
  warehouse_id?: string; // For distance/freight calculation (origin); freight defaults to South Jordan, UT
  pickup_location?: string; // For local pickup (legacy - use warehouse_ids instead)
  warehouse_ids?: string[]; // For local pickup - multiple warehouses
  base_cost?: number; // For freight - flat charge per order
  per_unit_cost?: number; // For freight - charge per unit (e.g. per panel)
  per_mile_cost?: number; // For freight - charge per mile from origin, per order
  api_config?: {
    provider: string;
    settings: Record<string, any>;
  };
}

// Product model
export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  image_url?: string;
  data_sheet_url?: string;
  category_id?: string;
  sku: string;
  slug?: string;
  tax_percentage: number;
  shipping_methods?: ShippingMethod[];
  pallet_quantity?: number | null;
  pallet_pricing?: PalletPricingConfig | null;
  is_bundle: boolean;
  bundle_pricing_type: 'calculated' | 'fixed';
  bundle_discount_percentage: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductWithCategory extends Product {
  category_name?: string;
}

// Product image model
export interface ProductImage {
  id: string;
  product_id: string;
  image_url: string;
  alt_text?: string;
  sort_order: number;
  created_at: string;
}

export interface ProductWithImages extends ProductWithCategory {
  images?: ProductImage[];
}

export interface ProductWithFirstImage extends ProductWithCategory {
  first_image_url?: string;
}

// Product Bundle Item model
export interface ProductBundleItem {
  id: string;
  bundle_product_id: string;
  component_product_id: string;
  quantity: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ProductBundleItemWithProduct extends ProductBundleItem {
  component_product_name?: string;
  component_product_sku?: string;
  component_product_price?: number;
  component_product_image_url?: string;
  component_product_description?: string;
}

export interface ProductWithBundleItems extends ProductWithImages {
  bundle_items?: ProductBundleItemWithProduct[];
  calculated_price?: number;
  total_component_price?: number;
}

// Helper function to parse shipping methods from JSON
function parseShippingMethods(product: any): Product {
  if (product.shipping_methods && typeof product.shipping_methods === 'string') {
    try {
      product.shipping_methods = JSON.parse(product.shipping_methods);
    } catch (e) {
      product.shipping_methods = null;
    }
  }
  if (product.pallet_pricing && typeof product.pallet_pricing === 'string') {
    try {
      product.pallet_pricing = JSON.parse(product.pallet_pricing);
    } catch (e) {
      product.pallet_pricing = null;
    }
  }
  return product;
}

export const ProductModel = {
  async getAll(limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.is_active = TRUE
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getAllIncludingInactive(limit = 50, offset = 0): Promise<ProductWithFirstImage[]> {
    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getDashboardOptionsIncludingInactive(): Promise<Array<Pick<Product, 'id' | 'name' | 'sku' | 'is_active'>>> {
    return executeQuery<Array<Pick<Product, 'id' | 'name' | 'sku' | 'is_active'>>[number]>(
      `SELECT id, name, sku, is_active
       FROM products
       ORDER BY name ASC, sku ASC`
    );
  },

  async search(query: string, limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    const searchTerm = `%${query}%`;
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.is_active = TRUE AND (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [searchTerm, searchTerm, searchTerm, limit, offset]
    );
  },

  async searchIncludingInactive(query: string, limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    const searchTerm = `%${query}%`;
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [searchTerm, searchTerm, searchTerm, limit, offset]
    );
  },

  async getById(_id: string): Promise<Product | null> {
    const product = await getOne<Product>('SELECT * FROM products WHERE id = ?', [_id]);
    return product ? parseShippingMethods(product) : null;
  },

  async getBySku(sku: string): Promise<Product | null> {
    const product = await getOne<Product>('SELECT * FROM products WHERE sku = ?', [sku]);
    return product ? parseShippingMethods(product) : null;
  },

  async getBySlug(slug: string): Promise<Product | null> {
    const product = await getOne<Product>('SELECT * FROM products WHERE slug = ? AND is_active = TRUE', [slug]);
    return product ? parseShippingMethods(product) : null;
  },

  async getBySlugIncludingInactive(slug: string): Promise<Product | null> {
    const product = await getOne<Product>('SELECT * FROM products WHERE slug = ?', [slug]);
    return product ? parseShippingMethods(product) : null;
  },

  async create(data: Omit<Product, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    // Generate slug if not provided
    const slug = data.slug || generateProductSlug(data.name, data.sku);

    await executeSingle(
      'INSERT INTO products (name, description, price, image_url, data_sheet_url, category_id, sku, slug, tax_percentage, shipping_methods, pallet_quantity, pallet_pricing, is_bundle, bundle_pricing_type, bundle_discount_percentage, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        data.name,
        data.description,
        data.price,
        data.image_url || null,
        data.data_sheet_url || null,
        data.category_id || null,
        data.sku,
        slug,
        data.tax_percentage || 0,
        data.shipping_methods ? JSON.stringify(data.shipping_methods) : null,
        data.pallet_quantity || null,
        data.pallet_pricing ? JSON.stringify(normalizePalletPricing(data.pallet_pricing)) : null,
        data.is_bundle || false,
        data.bundle_pricing_type || 'calculated',
        data.bundle_discount_percentage || 0,
        data.is_active
      ]
    );

    const product = await getOne<{ id: string }>(
      'SELECT id FROM products WHERE name = ? AND sku = ? ORDER BY created_at DESC LIMIT 1',
      [data.name, data.sku]
    );
    return product!.id;
  },

  async update(id: string, data: Partial<Omit<Product, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.name !== undefined) {
      fields.push('name = ?');
      values.push(data.name);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      values.push(data.description);
    }
    if (data.price !== undefined) {
      fields.push('price = ?');
      values.push(data.price);
    }
    if (data.image_url !== undefined) {
      fields.push('image_url = ?');
      values.push(data.image_url);
    }
    if (data.data_sheet_url !== undefined) {
      fields.push('data_sheet_url = ?');
      values.push(data.data_sheet_url);
    }
    if (data.category_id !== undefined) {
      fields.push('category_id = ?');
      values.push(data.category_id);
    }
    if (data.sku !== undefined) {
      fields.push('sku = ?');
      values.push(data.sku);
    }
    if (data.slug !== undefined) {
      fields.push('slug = ?');
      values.push(data.slug);
    }
    if (data.tax_percentage !== undefined) {
      fields.push('tax_percentage = ?');
      values.push(data.tax_percentage);
    }
    if (data.shipping_methods !== undefined) {
      fields.push('shipping_methods = ?');
      values.push(data.shipping_methods ? JSON.stringify(data.shipping_methods) : null);
    }
    if (data.pallet_quantity !== undefined) {
      fields.push('pallet_quantity = ?');
      values.push(data.pallet_quantity || null);
    }
    if (data.pallet_pricing !== undefined) {
      fields.push('pallet_pricing = ?');
      values.push(data.pallet_pricing ? JSON.stringify(normalizePalletPricing(data.pallet_pricing)) : null);
    }
    if (data.is_bundle !== undefined) {
      fields.push('is_bundle = ?');
      values.push(data.is_bundle);
    }
    if (data.bundle_pricing_type !== undefined) {
      fields.push('bundle_pricing_type = ?');
      values.push(data.bundle_pricing_type);
    }
    if (data.bundle_discount_percentage !== undefined) {
      fields.push('bundle_discount_percentage = ?');
      values.push(data.bundle_discount_percentage);
    }
    if (data.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(data.is_active);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE products SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM products WHERE id = ? ', [_id]);
  },

  async deleteAll(): Promise<number> {
    const countResult = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM products');
    const count = countResult?.count || 0;

    if (count > 0) {
      // Delete all product images first (due to foreign key constraints)
      await executeSingle('DELETE FROM product_images');
      // Then delete all products
      await executeSingle('DELETE FROM products');
    }

    return count;
  },

  async getCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM products WHERE is_active = TRUE');
    return result?.count || 0;
  },

  async getTotalCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM products');
    return result?.count || 0;
  },

  async getSearchCount(query: string): Promise<number> {
    const searchTerm = `%${query}%`;
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE is_active = TRUE AND (name LIKE ? OR description LIKE ? OR sku LIKE ?)',
      [searchTerm, searchTerm, searchTerm]
    );
    return result?.count || 0;
  },

  async getSearchCountIncludingInactive(query: string): Promise<number> {
    const searchTerm = `%${query}%`;
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE (name LIKE ? OR description LIKE ? OR sku LIKE ?)',
      [searchTerm, searchTerm, searchTerm]
    );
    return result?.count || 0;
  },

  async getByCategory(_categoryId: string, limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.is_active = TRUE AND p.category_id = ?
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [_categoryId, limit, offset]
    );
  },

  async getCategoryCount(categoryId: string): Promise<number> {
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE is_active = TRUE AND category_id = ?',
      [categoryId]
    );
    return result?.count || 0;
  },

  async getByCategoryIncludingInactive(categoryId: string, limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.category_id = ?
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [categoryId, limit, offset]
    );
  },

  async getCategoryCountIncludingInactive(categoryId: string): Promise<number> {
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE category_id = ?',
      [categoryId]
    );
    return result?.count || 0;
  },

  async searchByCategory(query: string, categoryId: string, limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    const searchTerm = `%${query}%`;
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.is_active = TRUE AND p.category_id = ? AND (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [categoryId, searchTerm, searchTerm, searchTerm, limit, offset]
    );
  },

  async getSearchByCategoryCount(query: string, categoryId: string): Promise<number> {
    const searchTerm = `%${query}%`;
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE is_active = TRUE AND category_id = ? AND (name LIKE ? OR description LIKE ? OR sku LIKE ?)',
      [categoryId, searchTerm, searchTerm, searchTerm]
    );
    return result?.count || 0;
  },

  async searchByCategoryIncludingInactive(query: string, categoryId: string, limit = 50, offset = 0, sort = ''): Promise<ProductWithFirstImage[]> {
    const searchTerm = `%${query}%`;
    let orderBy = 'p.created_at DESC'; // default sort

    switch (sort) {
      case 'name_asc':
        orderBy = 'p.name ASC';
        break;
      case 'name_desc':
        orderBy = 'p.name DESC';
        break;
      case 'price_asc':
        orderBy = 'p.price ASC';
        break;
      case 'price_desc':
        orderBy = 'p.price DESC';
        break;
      case 'newest':
        orderBy = 'p.created_at DESC';
        break;
      case 'oldest':
        orderBy = 'p.created_at ASC';
        break;
    }

    return executeQuery<ProductWithFirstImage>(
      `SELECT p.*, pc.name as category_name,
       (SELECT pi.image_url FROM product_images pi
        WHERE pi.product_id = p.id
        ORDER BY pi.sort_order ASC, pi.created_at ASC
        LIMIT 1) as first_image_url
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.category_id = ? AND (p.name LIKE ? OR p.description LIKE ? OR p.sku LIKE ?)
       ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [categoryId, searchTerm, searchTerm, searchTerm, limit, offset]
    );
  },

  async getSearchByCategoryCountIncludingInactive(query: string, categoryId: string): Promise<number> {
    const searchTerm = `%${query}%`;
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM products WHERE category_id = ? AND (name LIKE ? OR description LIKE ? OR sku LIKE ?)',
      [categoryId, searchTerm, searchTerm, searchTerm]
    );
    return result?.count || 0;
  },

  async getWithBundleItems(id: string): Promise<ProductWithBundleItems | null> {
    const product = await this.getById(id);
    if (!product) return null;

    const productWithCategory = product as ProductWithBundleItems;

    if (product.is_bundle) {
      const bundleItems = await ProductBundleItemModel.getByBundleId(id);
      const bundlePricing = await ProductBundleItemModel.calculateBundlePrice(id);

      productWithCategory.bundle_items = bundleItems;
      productWithCategory.total_component_price = bundlePricing.totalPrice;

      // Calculate final price based on pricing type
      if (product.bundle_pricing_type === 'calculated') {
        const discountAmount = (bundlePricing.totalPrice * product.bundle_discount_percentage) / 100;
        productWithCategory.calculated_price = bundlePricing.totalPrice - discountAmount;
      } else {
        productWithCategory.calculated_price = product.price;
      }
    }

    return productWithCategory;
  }
};

// Product Bundle Item model
export const ProductBundleItemModel = {
  async getByBundleId(bundleProductId: string): Promise<ProductBundleItemWithProduct[]> {
    return executeQuery<ProductBundleItemWithProduct>(
      `SELECT pbi.*, p.name as component_product_name, p.sku as component_product_sku,
              p.price as component_product_price, p.description as component_product_description,
              COALESCE(
                (SELECT pi.image_url FROM product_images pi
                 WHERE pi.product_id = p.id
                 ORDER BY pi.sort_order ASC, pi.created_at ASC
                 LIMIT 1),
                p.image_url
              ) as component_product_image_url
       FROM product_bundle_items pbi
       LEFT JOIN products p ON pbi.component_product_id = p.id
       WHERE pbi.bundle_product_id = ?
       ORDER BY pbi.sort_order ASC, pbi.created_at ASC`,
      [bundleProductId]
    );
  },

  async getByComponentId(componentProductId: string): Promise<ProductBundleItem[]> {
    return executeQuery<ProductBundleItem>(
      'SELECT * FROM product_bundle_items WHERE component_product_id = ?',
      [componentProductId]
    );
  },

  async create(data: Omit<ProductBundleItem, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO product_bundle_items (bundle_product_id, component_product_id, quantity, sort_order) VALUES (?, ?, ?, ?)',
      [data.bundle_product_id, data.component_product_id, data.quantity, data.sort_order || 0]
    );

    const item = await getOne<{ id: string }>(
      'SELECT id FROM product_bundle_items WHERE bundle_product_id = ? AND component_product_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.bundle_product_id, data.component_product_id]
    );
    return item!.id;
  },

  async update(id: string, data: Partial<Omit<ProductBundleItem, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.quantity !== undefined) {
      fields.push('quantity = ?');
      values.push(data.quantity);
    }
    if (data.sort_order !== undefined) {
      fields.push('sort_order = ?');
      values.push(data.sort_order);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE product_bundle_items SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM product_bundle_items WHERE id = ?', [id]);
  },

  async deleteByBundleId(bundleProductId: string): Promise<void> {
    await executeSingle('DELETE FROM product_bundle_items WHERE bundle_product_id = ?', [bundleProductId]);
  },

  async deleteByComponentId(componentProductId: string): Promise<void> {
    await executeSingle('DELETE FROM product_bundle_items WHERE component_product_id = ?', [componentProductId]);
  },

  async calculateBundlePrice(bundleProductId: string): Promise<{ totalPrice: number; componentCount: number }> {
    const result = await getOne<{ total_price: number; component_count: number }>(
      `SELECT COALESCE(SUM(p.price * pbi.quantity), 0) as total_price,
              COUNT(pbi.id) as component_count
       FROM product_bundle_items pbi
       LEFT JOIN products p ON pbi.component_product_id = p.id
       WHERE pbi.bundle_product_id = ? AND p.is_active = TRUE`,
      [bundleProductId]
    );

    return {
      totalPrice: result?.total_price || 0,
      componentCount: result?.component_count || 0
    };
  },

  async calculateBundleInventory(bundleProductId: string, warehouseId?: string): Promise<{ availableQuantity: number; limitingComponent?: string }> {
    const bundleItems = await this.getByBundleId(bundleProductId);

    if (bundleItems.length === 0) {
      return { availableQuantity: 0 };
    }

    let minAvailableQuantity = Infinity;
    let limitingComponent = '';

    for (const item of bundleItems) {
      // Get inventory for this component
      const inventoryQuery = warehouseId
        ? `SELECT COALESCE(SUM(quantity), 0) as total_quantity
           FROM inventory
           WHERE product_id = ? AND warehouse_id = ?`
        : `SELECT COALESCE(SUM(quantity), 0) as total_quantity
           FROM inventory
           WHERE product_id = ?`;

      const params = warehouseId
        ? [item.component_product_id, warehouseId]
        : [item.component_product_id];

      const inventoryResult = await getOne<{ total_quantity: number }>(inventoryQuery, params);
      const availableQuantity = inventoryResult?.total_quantity || 0;

      // Calculate how many bundles we can make with this component
      const bundlesFromThisComponent = Math.floor(availableQuantity / item.quantity);

      if (bundlesFromThisComponent < minAvailableQuantity) {
        minAvailableQuantity = bundlesFromThisComponent;
        limitingComponent = item.component_product_name || item.component_product_id;
      }
    }

    return {
      availableQuantity: minAvailableQuantity === Infinity ? 0 : minAvailableQuantity,
      limitingComponent: minAvailableQuantity === Infinity ? undefined : limitingComponent
    };
  },

  async expandBundleForOrder(bundleProductId: string, bundleQuantity: number): Promise<Array<{product_id: string, quantity: number, price: number}>> {
    const bundleItems = await this.getByBundleId(bundleProductId);
    const expandedItems = [];

    for (const item of bundleItems) {
      if (item.component_product_price !== undefined) {
        expandedItems.push({
          product_id: item.component_product_id,
          quantity: item.quantity * bundleQuantity,
          price: Number(item.component_product_price) || 0
        });
      }
    }

    return expandedItems;
  }
};

export const ProductImageModel = {
  async getByProductId(productId: string): Promise<ProductImage[]> {
    return executeQuery<ProductImage>(
      'SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order ASC, created_at ASC',
      [productId]
    );
  },

  async create(data: Omit<ProductImage, 'id' | 'created_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO product_images (product_id, image_url, alt_text, sort_order) VALUES (?, ?, ?, ?)',
      [data.product_id, data.image_url, data.alt_text || null, data.sort_order]
    );

    const image = await getOne<{ id: string }>(
      'SELECT id FROM product_images WHERE product_id = ? AND image_url = ? ORDER BY created_at DESC LIMIT 1',
      [data.product_id, data.image_url]
    );
    return image!.id;
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM product_images WHERE id = ? ', [_id]);
  },

  async deleteByProductId(productId: string): Promise<void> {
    await executeSingle('DELETE FROM product_images WHERE product_id = ? ', [productId]);
  },

  async updateSortOrder(_id: string, sortOrder: number): Promise<void> {
    await executeSingle('UPDATE product_images SET sort_order = ? WHERE id = ? ', [sortOrder, _id]);
  }
};

// Order model
export interface Order {
  id: string;
  contact_id: string;
  warehouse_id?: string;
  affiliate_code_id?: string;
  status: string;
  total: number | string;
  order_date: string;
  notes?: string;
  carrier_name?: string | null;
  pro_number?: string | null;
  delivery_option?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrderWithContact extends Order {
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  contact_city?: string;
  contact_state?: string;
  contact_zip?: string;
  contact_address?: string;
  contact_latitude?: number | null;
  contact_longitude?: number | null;
  total_internal_cost?: number;
  matt_profit_amount?: number;
  total_paid?: number;
  balance_owed?: number;
}

// Order Item model
export interface OrderItem {
  id: string;
  order_id: string;
  product_id: string;
  quantity: number;
  price: number | string;
  warehouse_id?: string;
  created_at: string;
}

export interface OrderItemWithProduct extends OrderItem {
  product_name?: string;
  product_sku?: string;
  product_slug?: string;
}

export interface OrderWithItems extends OrderWithContact {
  items?: OrderItemWithProduct[];
  costItems?: CostItemWithCategory[];
  payments?: Payment[];
  total_paid?: number;
  balance_owed?: number;
}

// Invoice model
export interface Invoice {
  id: string;
  order_id: string;
  invoice_number: string;
  amount: number | string;
  status: 'pending' | 'sent' | 'paid' | 'overdue' | 'cancelled';
  due_date: string;
  /** Customer-facing invoice date; falls back to created_at when not set. */
  invoice_date?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceWithOrder extends Invoice {
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  contact_city?: string;
  contact_state?: string;
  contact_address?: string;
  order_date?: string;
  order_status?: string;
  order_notes?: string;
}

// Cost Category model
export interface CostCategory {
  id: string;
  name: string;
  description?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

// Cost Item model
export interface CostItem {
  id: string;
  order_id: string;
  category_id: string;
  amount: number | string;
  created_at: string;
  updated_at: string;
}

export interface CostItemWithCategory extends CostItem {
  category_name?: string;
}

// Payment model
export interface Payment {
  id: string;
  order_id: string;
  payment_date: string;
  payment_type: string;
  amount: number | string;
  processing_fee?: number | string;
  stripe_payment_intent_id?: string | null;
  notes?: string;
  created_at: string;
  updated_at: string;
}

// Listing Platform model
export interface ListingPlatform {
  id: string;
  name: string;
  display_name: string;
  api_endpoint?: string;
  requires_auth: boolean;
  is_active: boolean;
  configuration: Record<string, any>;
  credentials?: Record<string, any>; // For frontend use only
  created_at: string;
  updated_at: string;
}

// Listing Template model
export interface ListingTemplate {
  id: string;
  platform_id: string;
  name: string;
  title_template?: string;
  description_template?: string;
  category_mapping: Record<string, string>;
  price_adjustment_type: 'none' | 'percentage' | 'fixed';
  price_adjustment_value: number;
  shipping_template?: Record<string, any>;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ListingTemplateWithPlatform extends ListingTemplate {
  platform_name?: string;
  platform_display_name?: string;
}

// Product Listing model
export interface ProductListing {
  id: string;
  product_id: string;
  platform_id: string;
  template_id?: string;
  external_listing_id?: string;
  title?: string;
  description?: string;
  price?: number;
  status: 'draft' | 'pending' | 'active' | 'paused' | 'ended' | 'error';
  listing_url?: string;
  error_message?: string;
  last_sync_at?: string;
  auto_sync: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductListingWithDetails extends ProductListing {
  product_name?: string;
  product_sku?: string;
  platform_name?: string;
  platform_display_name?: string;
  template_name?: string;
}

// Listing Image model
export interface ListingImage {
  id: string;
  listing_id: string;
  product_image_id?: string;
  external_image_id?: string;
  image_url: string;
  sort_order: number;
  upload_status: 'pending' | 'uploaded' | 'failed';
  created_at: string;
}

// Platform Credentials model
export interface PlatformCredentials {
  id: string;
  platform_id: string;
  user_id: string;
  credential_type: 'api_key' | 'oauth' | 'username_password';
  credentials: Record<string, any>;
  is_active: boolean;
  expires_at?: string;
  created_at: string;
  updated_at: string;
}

export interface PlatformCredentialsWithPlatform extends PlatformCredentials {
  platform_name?: string;
  platform_display_name?: string;
}

// Project model
export interface Project {
  id: string;
  name: string;
  description?: string;
  status: 'planning' | 'active' | 'on_hold' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  start_date?: string;
  due_date?: string;
  completion_date?: string;
  budget?: number;
  owner_id?: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectWithDetails extends Project {
  owner_name?: string;
  created_by_name?: string;
  task_count?: number;
  completed_task_count?: number;
  member_count?: number;
}

// Task model
export interface Task {
  id: string;
  project_id: string;
  title: string;
  description?: string;
  status: 'todo' | 'in_progress' | 'review' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assigned_to?: string;
  created_by: string;
  start_date?: string;
  due_date?: string;
  completion_date?: string;
  estimated_hours?: number;
  actual_hours?: number;
  parent_task_id?: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface TaskWithDetails extends Task {
  assigned_to_name?: string;
  created_by_name?: string;
  project_name?: string;
  subtask_count?: number;
  completed_subtask_count?: number;
}

// Project Member model
export interface ProjectMember {
  id: string;
  project_id: string;
  user_id: string;
  role: 'owner' | 'manager' | 'member' | 'viewer';
  joined_at: string;
}

export interface ProjectMemberWithDetails extends ProjectMember {
  user_name?: string;
  user_email?: string;
}

// Task Comment model
export interface TaskComment {
  id: string;
  task_id: string;
  user_id: string;
  comment: string;
  created_at: string;
  updated_at: string;
}

export interface TaskCommentWithDetails extends TaskComment {
  user_name?: string;
}

// Project Model
export const ProjectModel = {
  async getAll(limit?: number, offset?: number): Promise<ProjectWithDetails[]> {
    const limitClause = limit ? `LIMIT ${limit}` : '';
    const offsetClause = offset ? `OFFSET ${offset}` : '';

    const projects = await executeQuery<ProjectWithDetails>(
      `SELECT
        p.*,
        CONCAT(owner.first_name, ' ', owner.last_name) as owner_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        COUNT(DISTINCT t.id) as task_count,
        COUNT(DISTINCT CASE WHEN t.status = 'completed' THEN t.id END) as completed_task_count,
        COUNT(DISTINCT pm.user_id) as member_count
       FROM projects p
       LEFT JOIN profiles owner ON p.owner_id = owner.id
       LEFT JOIN profiles creator ON p.created_by = creator.id
       LEFT JOIN tasks t ON p.id = t.project_id
       LEFT JOIN project_members pm ON p.id = pm.project_id
       GROUP BY p.id
       ORDER BY p.updated_at DESC
       ${limitClause} ${offsetClause}`,
      []
    );
    return projects || [];
  },

  async getById(id: string): Promise<ProjectWithDetails | null> {
    const project = await getOne<ProjectWithDetails>(
      `SELECT
        p.*,
        CONCAT(owner.first_name, ' ', owner.last_name) as owner_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        COUNT(DISTINCT t.id) as task_count,
        COUNT(DISTINCT CASE WHEN t.status = 'completed' THEN t.id END) as completed_task_count,
        COUNT(DISTINCT pm.user_id) as member_count
       FROM projects p
       LEFT JOIN profiles owner ON p.owner_id = owner.id
       LEFT JOIN profiles creator ON p.created_by = creator.id
       LEFT JOIN tasks t ON p.id = t.project_id
       LEFT JOIN project_members pm ON p.id = pm.project_id
       WHERE p.id = ?
       GROUP BY p.id`,
      [id]
    );
    return project;
  },

  async create(data: Omit<Project, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO projects (name, description, status, priority, start_date, due_date, budget, owner_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.name, data.description || null, data.status, data.priority, data.start_date || null, data.due_date || null, data.budget || null, data.owner_id || null, data.created_by]
    );

    const project = await getOne<{ id: string }>(
      'SELECT id FROM projects WHERE name = ? AND created_by = ? ORDER BY created_at DESC LIMIT 1',
      [data.name, data.created_by]
    );
    return project!.id;
  },

  async update(id: string, data: Partial<Omit<Project, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.name !== undefined) {
      fields.push('name = ?');
      values.push(data.name);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      values.push(data.description || null);
    }
    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
    }
    if (data.priority !== undefined) {
      fields.push('priority = ?');
      values.push(data.priority);
    }
    if (data.start_date !== undefined) {
      fields.push('start_date = ?');
      values.push(data.start_date || null);
    }
    if (data.due_date !== undefined) {
      fields.push('due_date = ?');
      values.push(data.due_date || null);
    }
    if (data.completion_date !== undefined) {
      fields.push('completion_date = ?');
      values.push(data.completion_date || null);
    }
    if (data.budget !== undefined) {
      fields.push('budget = ?');
      values.push(data.budget || null);
    }
    if (data.owner_id !== undefined) {
      fields.push('owner_id = ?');
      values.push(data.owner_id || null);
    }

    if (fields.length > 0) {
      values.push(id);
      await executeSingle(
        `UPDATE projects SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
    }
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM projects WHERE id = ?', [id]);
  },

  async getByStatus(status: string): Promise<ProjectWithDetails[]> {
    const projects = await executeQuery<ProjectWithDetails>(
      `SELECT
        p.*,
        CONCAT(owner.first_name, ' ', owner.last_name) as owner_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        COUNT(DISTINCT t.id) as task_count,
        COUNT(DISTINCT CASE WHEN t.status = 'completed' THEN t.id END) as completed_task_count,
        COUNT(DISTINCT pm.user_id) as member_count
       FROM projects p
       LEFT JOIN profiles owner ON p.owner_id = owner.id
       LEFT JOIN profiles creator ON p.created_by = creator.id
       LEFT JOIN tasks t ON p.id = t.project_id
       LEFT JOIN project_members pm ON p.id = pm.project_id
       WHERE p.status = ?
       GROUP BY p.id
       ORDER BY p.updated_at DESC`,
      [status]
    );
    return projects || [];
  }
};

// Task Model
export const TaskModel = {
  async getAll(limit?: number, offset?: number): Promise<TaskWithDetails[]> {
    const limitClause = limit ? `LIMIT ${limit}` : '';
    const offsetClause = offset ? `OFFSET ${offset}` : '';

    const tasks = await executeQuery<TaskWithDetails>(
      `SELECT
        t.*,
        CONCAT(assigned.first_name, ' ', assigned.last_name) as assigned_to_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        p.name as project_name,
        COUNT(DISTINCT st.id) as subtask_count,
        COUNT(DISTINCT CASE WHEN st.status = 'completed' THEN st.id END) as completed_subtask_count
       FROM tasks t
       LEFT JOIN profiles assigned ON t.assigned_to = assigned.id
       LEFT JOIN profiles creator ON t.created_by = creator.id
       LEFT JOIN projects p ON t.project_id = p.id
       LEFT JOIN tasks st ON t.id = st.parent_task_id
       GROUP BY t.id
       ORDER BY t.sort_order ASC, t.created_at DESC
       ${limitClause} ${offsetClause}`,
      []
    );
    return tasks || [];
  },

  async getByProjectId(projectId: string): Promise<TaskWithDetails[]> {
    const tasks = await executeQuery<TaskWithDetails>(
      `SELECT
        t.*,
        CONCAT(assigned.first_name, ' ', assigned.last_name) as assigned_to_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        p.name as project_name,
        COUNT(DISTINCT st.id) as subtask_count,
        COUNT(DISTINCT CASE WHEN st.status = 'completed' THEN st.id END) as completed_subtask_count
       FROM tasks t
       LEFT JOIN profiles assigned ON t.assigned_to = assigned.id
       LEFT JOIN profiles creator ON t.created_by = creator.id
       LEFT JOIN projects p ON t.project_id = p.id
       LEFT JOIN tasks st ON t.id = st.parent_task_id
       WHERE t.project_id = ?
       GROUP BY t.id
       ORDER BY t.sort_order ASC, t.created_at DESC`,
      [projectId]
    );
    return tasks || [];
  },

  async getById(id: string): Promise<TaskWithDetails | null> {
    const task = await getOne<TaskWithDetails>(
      `SELECT
        t.*,
        CONCAT(assigned.first_name, ' ', assigned.last_name) as assigned_to_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        p.name as project_name,
        COUNT(DISTINCT st.id) as subtask_count,
        COUNT(DISTINCT CASE WHEN st.status = 'completed' THEN st.id END) as completed_subtask_count
       FROM tasks t
       LEFT JOIN profiles assigned ON t.assigned_to = assigned.id
       LEFT JOIN profiles creator ON t.created_by = creator.id
       LEFT JOIN projects p ON t.project_id = p.id
       LEFT JOIN tasks st ON t.id = st.parent_task_id
       WHERE t.id = ?
       GROUP BY t.id`,
      [id]
    );
    return task;
  },

  async create(data: Omit<Task, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO tasks (project_id, title, description, status, priority, assigned_to, created_by, start_date, due_date, estimated_hours, parent_task_id, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.project_id, data.title, data.description || null, data.status, data.priority, data.assigned_to || null, data.created_by, data.start_date || null, data.due_date || null, data.estimated_hours || null, data.parent_task_id || null, data.sort_order]
    );

    const task = await getOne<{ id: string }>(
      'SELECT id FROM tasks WHERE title = ? AND project_id = ? AND created_by = ? ORDER BY created_at DESC LIMIT 1',
      [data.title, data.project_id, data.created_by]
    );
    return task!.id;
  },

  async update(id: string, data: Partial<Omit<Task, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.title !== undefined) {
      fields.push('title = ?');
      values.push(data.title);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      values.push(data.description || null);
    }
    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);

      // Set completion date when marking as completed
      if (data.status === 'completed') {
        fields.push('completion_date = ?');
        values.push(new Date().toISOString().split('T')[0]);
      }
    }
    if (data.priority !== undefined) {
      fields.push('priority = ?');
      values.push(data.priority);
    }
    if (data.assigned_to !== undefined) {
      fields.push('assigned_to = ?');
      values.push(data.assigned_to || null);
    }
    if (data.start_date !== undefined) {
      fields.push('start_date = ?');
      values.push(data.start_date || null);
    }
    if (data.due_date !== undefined) {
      fields.push('due_date = ?');
      values.push(data.due_date || null);
    }
    if (data.estimated_hours !== undefined) {
      fields.push('estimated_hours = ?');
      values.push(data.estimated_hours || null);
    }
    if (data.actual_hours !== undefined) {
      fields.push('actual_hours = ?');
      values.push(data.actual_hours || null);
    }
    if (data.sort_order !== undefined) {
      fields.push('sort_order = ?');
      values.push(data.sort_order);
    }

    if (fields.length > 0) {
      values.push(id);
      await executeSingle(
        `UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
    }
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM tasks WHERE id = ?', [id]);
  },

  async getByAssignedUser(userId: string): Promise<TaskWithDetails[]> {
    const tasks = await executeQuery<TaskWithDetails>(
      `SELECT
        t.*,
        CONCAT(assigned.first_name, ' ', assigned.last_name) as assigned_to_name,
        CONCAT(creator.first_name, ' ', creator.last_name) as created_by_name,
        p.name as project_name,
        COUNT(DISTINCT st.id) as subtask_count,
        COUNT(DISTINCT CASE WHEN st.status = 'completed' THEN st.id END) as completed_subtask_count
       FROM tasks t
       LEFT JOIN profiles assigned ON t.assigned_to = assigned.id
       LEFT JOIN profiles creator ON t.created_by = creator.id
       LEFT JOIN projects p ON t.project_id = p.id
       LEFT JOIN tasks st ON t.id = st.parent_task_id
       WHERE t.assigned_to = ?
       GROUP BY t.id
       ORDER BY t.sort_order ASC, t.created_at DESC`,
      [userId]
    );
    return tasks || [];
  }
};

// User Model for project/task assignments
export const UserModel = {
  async getAll(): Promise<{ id: string; name: string; email: string; role: string }[]> {
    const users = await executeQuery<any>(
      `SELECT
        u.id,
        CONCAT(p.first_name, ' ', p.last_name) as name,
        p.email,
        r.name as role
       FROM users u
       JOIN profiles p ON u.id = p.id
       LEFT JOIN roles r ON p.role_id = r.id
       WHERE r.name != 'contact'
       ORDER BY p.first_name, p.last_name`,
      []
    );
    return users || [];
  },

  async getById(id: string): Promise<{ id: string; name: string; email: string; role: string } | null> {
    const user = await getOne<any>(
      `SELECT
        u.id,
        CONCAT(p.first_name, ' ', p.last_name) as name,
        p.email,
        r.name as role
       FROM users u
       JOIN profiles p ON u.id = p.id
       LEFT JOIN roles r ON p.role_id = r.id
       WHERE u.id = ?`,
      [id]
    );
	    return user;
	  },

	  async updateRole(id: string, role: string): Promise<void> {
	    // Update the user's role by setting their profile.role_id based on roles.name
	    await executeSingle(
	      `UPDATE profiles
	       SET role_id = (SELECT id FROM roles WHERE name = ?)
	       WHERE id = ?`,
	      [role, id]
	    );
	  }
};

// Product Cost Breakdown model
export interface ProductCostBreakdown {
  id: string;
  product_id: string;
  category_id: string;
  calculation_type: 'percentage' | 'fixed_amount';
  value: number;
  created_at: string;
  updated_at: string;
}

export interface ProductCostBreakdownWithCategory extends ProductCostBreakdown {
  category_name?: string;
}

// Cart item interface for frontend cart management
export interface CartItem {
  product_id: string;
  product_name: string;
  product_sku: string;
  product_price: number;
  product_image_url?: string;
  product_tax_percentage: number;
  quantity: number;
  is_pallet?: boolean;
  pallet_quantity?: number;
  product_regular_price?: number;
}

// Helper function to build ORDER BY clause for orders
const buildOrderByClause = (sortField: string, sortDirection: string): string => {
  const validFields = {
    'id': 'o.id',
    'contact_name': 'c.name',
    'contact_city': 'c.city',
    'status': 'o.status',
    'total': 'o.total',
    'total_internal_cost': 'total_internal_cost',
    'order_date': 'o.order_date',
    'created_at': 'o.created_at'
  };

  const field = validFields[sortField as keyof typeof validFields] || 'o.order_date';
  const direction = sortDirection.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  return `ORDER BY ${field} ${direction}, o.created_at DESC`;
};

export type DashboardTimePeriod = 'year' | 'month' | 'week' | 'day' | 'yoy';

export interface ProductUnitsByStatusRow {
  year?: string;
  month?: string;
  week?: string;
  day?: string;
  month_num?: number;
  status: string;
  units: number;
}

const productUnitsPeriodSql: Record<DashboardTimePeriod, { select: string; groupBy: string; dateFilter: string; orderBy: string }> = {
  year: {
    select: 'YEAR(o.order_date) as year',
    groupBy: 'YEAR(o.order_date)',
    dateFilter: 'o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? YEAR)',
    orderBy: 'year ASC, status ASC',
  },
  month: {
    select: "DATE_FORMAT(o.order_date, '%Y-%m') as month",
    groupBy: "DATE_FORMAT(o.order_date, '%Y-%m')",
    dateFilter: 'o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)',
    orderBy: 'month ASC, status ASC',
  },
  week: {
    select: "CONCAT(YEAR(o.order_date), '-', LPAD(WEEK(o.order_date, 1), 2, '0')) as week",
    groupBy: 'YEAR(o.order_date), WEEK(o.order_date, 1)',
    dateFilter: 'o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)',
    orderBy: 'week ASC, status ASC',
  },
  day: {
    select: "DATE_FORMAT(o.order_date, '%Y-%m-%d') as day",
    groupBy: "DATE_FORMAT(o.order_date, '%Y-%m-%d')",
    dateFilter: 'o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)',
    orderBy: 'day ASC, status ASC',
  },
  yoy: {
    select: 'YEAR(o.order_date) as year, MONTH(o.order_date) as month_num',
    groupBy: 'YEAR(o.order_date), MONTH(o.order_date)',
    dateFilter: 'o.order_date >= MAKEDATE(YEAR(CURDATE()) - ? + 1, 1)',
    orderBy: 'year ASC, month_num ASC, status ASC',
  },
};

export const OrderModel = {
  async getAll(limit = 50, offset = 0, sortField = 'order_date', sortDirection = 'desc'): Promise<OrderWithContact[]> {
    const orderByClause = buildOrderByClause(sortField, sortDirection);
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              COALESCE(SUM(ci.amount), 0) as total_internal_cost,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0) as total_paid,
              (o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) as balance_owed
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN cost_items ci ON o.id = ci.order_id
       GROUP BY o.id, c.name, c.city, c.state, c.address, c.latitude, c.longitude
       ${orderByClause} LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getProductUnitsByStatus(
    timePeriod: DashboardTimePeriod,
    periodCount: number,
    productId?: string | null
  ): Promise<ProductUnitsByStatusRow[]> {
    const periodSql = productUnitsPeriodSql[timePeriod];
    const productFilter = productId ? 'AND oi.product_id = ?' : '';
    const params: Array<number | string> = productId ? [periodCount, productId] : [periodCount];

    return executeQuery<ProductUnitsByStatusRow>(
      `SELECT
         ${periodSql.select},
         o.status as status,
         SUM(oi.quantity) as units
       FROM orders o
       INNER JOIN order_items oi ON o.id = oi.order_id
       INNER JOIN products p ON oi.product_id = p.id
       WHERE ${periodSql.dateFilter}
         ${productFilter}
       GROUP BY ${periodSql.groupBy}, o.status
       ORDER BY ${periodSql.orderBy}`,
      params
    );
  },

  async search(query: string, limit = 50, offset = 0): Promise<OrderWithContact[]> {
    const searchTerm = `%${query}%`;
    return executeQuery<OrderWithContact>(
      `SELECT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE c.name LIKE ?
       ORDER BY o.order_date DESC, o.created_at DESC LIMIT ? OFFSET ?`,
      [searchTerm, limit, offset]
    );
  },

  async getSearchCount(query: string): Promise<number> {
    const searchTerm = `%${query}%`;
    const result = await getOne<{ count: number }>(
      `SELECT COUNT(*) as count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE c.name LIKE ?`,
      [searchTerm]
    );
    return result?.count || 0;
  },

  async searchWithFilters(filters: {
    search?: string;
    contactName?: string;
    city?: string;
    state?: string;
    productId?: string;
    status?: string | string[];
    minTotal?: number | null;
    maxTotal?: number | null;
    minBalanceOwed?: number | null;
    maxBalanceOwed?: number | null;
    startDate?: string;
    endDate?: string;
  }, limit = 50, offset = 0, sortField = 'order_date', sortDirection = 'desc'): Promise<OrderWithContact[]> {
    const conditions = [];
    const params = [];

    // General search (legacy support)
    if (filters.search) {
      conditions.push('c.name LIKE ?');
      params.push(`%${filters.search}%`);
    }

    // Contact name filter
    if (filters.contactName) {
      conditions.push('c.name LIKE ?');
      params.push(`%${filters.contactName}%`);
    }

    // City filter
    if (filters.city) {
      conditions.push('c.city LIKE ?');
      params.push(`%${filters.city}%`);
    }

    // State filter
    if (filters.state) {
      conditions.push('c.state = ?');
      params.push(filters.state);
    }

    // Product filter - orders that include this product in any line item
    if (filters.productId) {
      conditions.push('EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.product_id = ?)');
      params.push(filters.productId);
    }

    // Status filter
    if (filters.status) {
      if (Array.isArray(filters.status) && filters.status.length > 0) {
        const placeholders = filters.status.map(() => '?').join(',');
        conditions.push(`o.status IN (${placeholders})`);
        params.push(...filters.status);
      } else if (typeof filters.status === 'string' && filters.status) {
        conditions.push('o.status = ?');
        params.push(filters.status);
      }
    }

    // Total amount range filter
    if (filters.minTotal !== null && filters.minTotal !== undefined) {
      conditions.push('o.total >= ?');
      params.push(filters.minTotal);
    }
    if (filters.maxTotal !== null && filters.maxTotal !== undefined) {
      conditions.push('o.total <= ?');
      params.push(filters.maxTotal);
    }

    // Date range filter
    if (filters.startDate) {
      conditions.push('o.order_date >= ?');
      params.push(filters.startDate);
    }
    if (filters.endDate) {
      conditions.push('o.order_date <= ?');
      params.push(filters.endDate);
    }

    // Balance owed range filter (computed as total minus payments)
    if (filters.minBalanceOwed !== null && filters.minBalanceOwed !== undefined) {
      conditions.push('(o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) >= ?');
      params.push(filters.minBalanceOwed);
    }
    if (filters.maxBalanceOwed !== null && filters.maxBalanceOwed !== undefined) {
      conditions.push('(o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) <= ?');
      params.push(filters.maxBalanceOwed);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderByClause = buildOrderByClause(sortField, sortDirection);

    const query = `
      SELECT o.*,
             c.name as contact_name,
             c.city as contact_city,
             c.state as contact_state,
             c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
             COALESCE(SUM(ci.amount), 0) as total_internal_cost,
             COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0) as total_paid,
             (o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) as balance_owed
      FROM orders o
      LEFT JOIN contacts c ON o.contact_id = c.id
      LEFT JOIN cost_items ci ON o.id = ci.order_id
      ${whereClause}
      GROUP BY o.id, c.name, c.city, c.state, c.address, c.latitude, c.longitude
      ${orderByClause}
      LIMIT ? OFFSET ?
    `;

    params.push(limit, offset);
    return executeQuery<OrderWithContact>(query, params);
  },

  async getFilteredCount(filters: {
    search?: string;
    contactName?: string;
    city?: string;
    state?: string;
    productId?: string;
    status?: string | string[];
    minTotal?: number | null;
    maxTotal?: number | null;
    minBalanceOwed?: number | null;
    maxBalanceOwed?: number | null;
    startDate?: string;
    endDate?: string;
  }): Promise<number> {
    const conditions = [];
    const params = [];

    // General search (legacy support)
    if (filters.search) {
      conditions.push('c.name LIKE ?');
      params.push(`%${filters.search}%`);
    }

    // Contact name filter
    if (filters.contactName) {
      conditions.push('c.name LIKE ?');
      params.push(`%${filters.contactName}%`);
    }

    // City filter
    if (filters.city) {
      conditions.push('c.city LIKE ?');
      params.push(`%${filters.city}%`);
    }

    // State filter
    if (filters.state) {
      conditions.push('c.state = ?');
      params.push(filters.state);
    }

    // Product filter - orders that include this product in any line item
    if (filters.productId) {
      conditions.push('EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id AND oi.product_id = ?)');
      params.push(filters.productId);
    }

    // Status filter
    if (filters.status) {
      if (Array.isArray(filters.status) && filters.status.length > 0) {
        const placeholders = filters.status.map(() => '?').join(',');
        conditions.push(`o.status IN (${placeholders})`);
        params.push(...filters.status);
      } else if (typeof filters.status === 'string' && filters.status) {
        conditions.push('o.status = ?');
        params.push(filters.status);
      }
    }

    // Total amount range filter
    if (filters.minTotal !== null && filters.minTotal !== undefined) {
      conditions.push('o.total >= ?');
      params.push(filters.minTotal);
    }
    if (filters.maxTotal !== null && filters.maxTotal !== undefined) {
      conditions.push('o.total <= ?');
      params.push(filters.maxTotal);
    }

    // Date range filter
    if (filters.startDate) {
      conditions.push('o.order_date >= ?');
      params.push(filters.startDate);
    }
    if (filters.endDate) {
      conditions.push('o.order_date <= ?');
      params.push(filters.endDate);
    }

    // Balance owed range filter (computed as total minus payments)
    if (filters.minBalanceOwed !== null && filters.minBalanceOwed !== undefined) {
      conditions.push('(o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) >= ?');
      params.push(filters.minBalanceOwed);
    }
    if (filters.maxBalanceOwed !== null && filters.maxBalanceOwed !== undefined) {
      conditions.push('(o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) <= ?');
      params.push(filters.maxBalanceOwed);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const query = `
      SELECT COUNT(*) as count
      FROM orders o
      LEFT JOIN contacts c ON o.contact_id = c.id
      ${whereClause}
    `;

    const result = await getOne<{ count: number }>(query, params);
    return result?.count || 0;
  },

  async getAllByUser(_userId: string, limit = 50, offset = 0, sortField = 'order_date', sortDirection = 'desc'): Promise<OrderWithContact[]> {
    const orderByClause = buildOrderByClause(sortField, sortDirection);
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              COALESCE(SUM(ci.amount), 0) as total_internal_cost,
              COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0) as total_paid,
              (o.total - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.order_id = o.id), 0)) as balance_owed
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN cost_items ci ON o.id = ci.order_id
       WHERE c.user_id = ?
       GROUP BY o.id, c.name, c.city, c.state, c.address, c.latitude, c.longitude
       ${orderByClause} LIMIT ? OFFSET ?`,
      [_userId, limit, offset]
    );
  },

  async getById(_id: string): Promise<Order | null> {
    return getOne<Order>('SELECT * FROM orders WHERE id = ?', [_id]);
  },

	  async getByIdForUser(_id: string, _userId: string): Promise<OrderWithContact | null> {
	    return getOne<OrderWithContact>(
	      `SELECT o.*, c.name as contact_name, c.email as contact_email, c.phone as contact_phone
	       FROM orders o
	       LEFT JOIN contacts c ON o.contact_id = c.id
	       WHERE o.id = ? AND c.user_id = ?`,
	      [_id, _userId]
	    );
	  },

  async getCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM orders');
    return result?.count || 0;
  },

  async getCountByUser(userId: string): Promise<number> {
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM orders o LEFT JOIN contacts c ON o.contact_id = c.id WHERE c.user_id = ?',
      [userId]
    );
    return result?.count || 0;
  },

  async getCompletionStats(): Promise<{ complete: number; incomplete: number; total: number }> {
    const result = await getOne<{ complete: number; incomplete: number; total: number }>(
      `SELECT
         SUM(CASE WHEN status IN ('complete', 'paid') THEN 1 ELSE 0 END) as complete,
         SUM(CASE WHEN status NOT IN ('complete', 'paid') THEN 1 ELSE 0 END) as incomplete,
         COUNT(*) as total
       FROM orders`
    );
    return result || { complete: 0, incomplete: 0, total: 0 };
  },

  async getCompletionStatsByUser(userId: string): Promise<{ complete: number; incomplete: number; total: number }> {
    const result = await getOne<{ complete: number; incomplete: number; total: number }>(
      `SELECT
         SUM(CASE WHEN o.status IN ('complete', 'paid') THEN 1 ELSE 0 END) as complete,
         SUM(CASE WHEN o.status NOT IN ('complete', 'paid') THEN 1 ELSE 0 END) as incomplete,
         COUNT(*) as total
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE c.user_id = ?`,
      [userId]
    );
    return result || { complete: 0, incomplete: 0, total: 0 };
  },

  async getRecent(limit = 3): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*, c.name as contact_name
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       ORDER BY o.created_at DESC LIMIT ?`,
      [limit]
    );
  },

  async getRecentByUser(_userId: string, limit = 3): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*, c.name as contact_name
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE c.user_id = ?
       ORDER BY o.created_at DESC LIMIT ?`,
      [_userId, limit]
    );
  },

  async getByContactId(contactId: string, limit = 50, offset = 0): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              COALESCE(SUM(ci.amount), 0) as total_internal_cost
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN cost_items ci ON o.id = ci.order_id
       WHERE o.contact_id = ?
       GROUP BY o.id, c.name, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC LIMIT ? OFFSET ?`,
      [contactId, limit, offset]
    );
  },

  async getCountByContactId(contactId: string): Promise<number> {
    const result = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM orders WHERE contact_id = ?',
      [contactId]
    );
    return result?.count || 0;
  },

  async getRevenueByMonth(months = 12): Promise<Array<{ month: string; revenue: number; count: number }>> {
    return executeQuery<{ month: string; revenue: number; count: number }>(
      `SELECT
         DATE_FORMAT(order_date, '%Y-%m') as month,
         SUM(CAST(total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders
       WHERE status = 'complete'
         AND order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
       GROUP BY DATE_FORMAT(order_date, '%Y-%m')
       ORDER BY month ASC`,
      [months]
    );
  },

  async getRevenueByMonthYoY(years = 3): Promise<Array<{ year: string; month_num: number; revenue: number; count: number }>> {
    return executeQuery<{ year: string; month_num: number; revenue: number; count: number }>(
      `SELECT
         YEAR(order_date) as year,
         MONTH(order_date) as month_num,
         SUM(CAST(total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders
       WHERE status = 'complete'
         AND order_date >= MAKEDATE(YEAR(CURDATE()) - ? + 1, 1)
       GROUP BY YEAR(order_date), MONTH(order_date)
       ORDER BY year ASC, month_num ASC`,
      [years]
    );
  },

	  async getRevenueByYear(years = 5): Promise<Array<{ year: string; revenue: number; count: number }>> {
	    return executeQuery<{ year: string; revenue: number; count: number }>(
	      `SELECT
	         YEAR(order_date) as year,
	         SUM(CAST(total AS DECIMAL(10,2))) as revenue,
	         COUNT(*) as count
	       FROM orders
	       WHERE status = 'complete'
	         AND order_date >= DATE_SUB(CURDATE(), INTERVAL ? YEAR)
	       GROUP BY YEAR(order_date)
	       ORDER BY year ASC`,
	      [years]
	    );
	  },

	  async getRevenueByWeek(weeks = 20): Promise<Array<{ week: string; revenue: number; count: number }>> {
	    return executeQuery<{ week: string; revenue: number; count: number }>(
	      `SELECT
	         CONCAT(YEAR(order_date), '-', LPAD(WEEK(order_date, 1), 2, '0')) as week,
	         SUM(CAST(total AS DECIMAL(10,2))) as revenue,
	         COUNT(*) as count
	       FROM orders
	       WHERE status = 'complete'
	         AND order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)
	       GROUP BY YEAR(order_date), WEEK(order_date, 1)
	       ORDER BY week ASC`,
	      [weeks]
	    );
	  },

	  async getRevenueByDay(days = 31): Promise<Array<{ day: string; revenue: number; count: number }>> {
	    return executeQuery<{ day: string; revenue: number; count: number }>(
	      `SELECT
	         DATE_FORMAT(order_date, '%Y-%m-%d') as day,
	         SUM(CAST(total AS DECIMAL(10,2))) as revenue,
	         COUNT(*) as count
	       FROM orders
	       WHERE status = 'complete'
	         AND order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
	       GROUP BY DATE_FORMAT(order_date, '%Y-%m-%d')
	       ORDER BY day ASC`,
	      [days]
	    );
	  },

  async getRevenueByMonthAndState(months = 12): Promise<Array<{ month: string; state: string; revenue: number; count: number }>> {
    return executeQuery<{ month: string; state: string; revenue: number; count: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m') as month,
         COALESCE(c.state, 'Unknown') as state,
         SUM(CAST(o.total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m'), COALESCE(c.state, 'Unknown')
       ORDER BY month ASC, state ASC`,
      [months]
    );
  },

  async getRevenueByMonthAndStateYoY(years = 3): Promise<Array<{ year: string; month_num: number; state: string; revenue: number; count: number }>> {
    return executeQuery<{ year: string; month_num: number; state: string; revenue: number; count: number }>(
      `SELECT
         YEAR(o.order_date) as year,
         MONTH(o.order_date) as month_num,
         COALESCE(c.state, 'Unknown') as state,
         SUM(CAST(o.total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.status = 'complete'
         AND o.order_date >= MAKEDATE(YEAR(CURDATE()) - ? + 1, 1)
       GROUP BY YEAR(o.order_date), MONTH(o.order_date), COALESCE(c.state, 'Unknown')
       ORDER BY year ASC, month_num ASC, state ASC`,
      [years]
    );
  },

  async getRevenueByYearAndState(years = 5): Promise<Array<{ year: string; state: string; revenue: number; count: number }>> {
    return executeQuery<{ year: string; state: string; revenue: number; count: number }>(
      `SELECT
         YEAR(o.order_date) as year,
         COALESCE(c.state, 'Unknown') as state,
         SUM(CAST(o.total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? YEAR)
       GROUP BY YEAR(o.order_date), COALESCE(c.state, 'Unknown')
       ORDER BY year ASC, state ASC`,
      [years]
    );
  },

  async getRevenueByWeekAndState(weeks = 20): Promise<Array<{ week: string; state: string; revenue: number; count: number }>> {
    return executeQuery<{ week: string; state: string; revenue: number; count: number }>(
      `SELECT
         CONCAT(YEAR(o.order_date), '-', LPAD(WEEK(o.order_date, 1), 2, '0')) as week,
         COALESCE(c.state, 'Unknown') as state,
         SUM(CAST(o.total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)
       GROUP BY YEAR(o.order_date), WEEK(o.order_date, 1), COALESCE(c.state, 'Unknown')
       ORDER BY week ASC, state ASC`,
      [weeks]
    );
  },

  async getRevenueByDayAndState(days = 31): Promise<Array<{ day: string; state: string; revenue: number; count: number }>> {
    return executeQuery<{ day: string; state: string; revenue: number; count: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m-%d') as day,
         COALESCE(c.state, 'Unknown') as state,
         SUM(CAST(o.total AS DECIMAL(10,2))) as revenue,
         COUNT(*) as count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m-%d'), COALESCE(c.state, 'Unknown')
       ORDER BY day ASC, state ASC`,
      [days]
    );
  },

  async getOrdersByMonth(month: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*, c.name as contact_name
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE status = 'complete'
         AND DATE_FORMAT(o.order_date, '%Y-%m') = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [month]
    );
  },

  async getOrdersByMonthAndState(month: string, state: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.status = 'complete'
         AND DATE_FORMAT(o.order_date, '%Y-%m') = ?
         AND COALESCE(c.state, 'Unknown') = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [month, state]
    );
  },

  async getOrderCountsByStatusAndMonth(months = 12): Promise<Array<{ month: string; status: string; count: number }>> {
    return executeQuery<{ month: string; status: string; count: number }>(
      `SELECT
         DATE_FORMAT(order_date, '%Y-%m') as month,
         status,
         COUNT(*) as count
       FROM orders
       WHERE order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
       GROUP BY DATE_FORMAT(order_date, '%Y-%m'), status
       ORDER BY month ASC, status ASC`,
      [months]
    );
  },

  async getOrderCountsByStatusAndMonthYoY(years = 3): Promise<Array<{ year: string; month_num: number; status: string; count: number }>> {
    return executeQuery<{ year: string; month_num: number; status: string; count: number }>(
      `SELECT
         YEAR(order_date) as year,
         MONTH(order_date) as month_num,
         status,
         COUNT(*) as count
       FROM orders
       WHERE order_date >= MAKEDATE(YEAR(CURDATE()) - ? + 1, 1)
       GROUP BY YEAR(order_date), MONTH(order_date), status
       ORDER BY year ASC, month_num ASC, status ASC`,
      [years]
    );
  },

	  async getOrderCountsByStatusAndYear(years = 5): Promise<Array<{ year: string; status: string; count: number }>> {
	    return executeQuery<{ year: string; status: string; count: number }>(
	      `SELECT
	         YEAR(order_date) as year,
	         status,
	         COUNT(*) as count
	       FROM orders
	       WHERE order_date >= DATE_SUB(CURDATE(), INTERVAL ? YEAR)
	       GROUP BY YEAR(order_date), status
	       ORDER BY year ASC, status ASC`,
	      [years]
	    );
	  },

	  async getOrderCountsByStatusAndWeek(weeks = 20): Promise<Array<{ week: string; status: string; count: number }>> {
	    return executeQuery<{ week: string; status: string; count: number }>(
	      `SELECT
	         CONCAT(YEAR(order_date), '-', LPAD(WEEK(order_date, 1), 2, '0')) as week,
	         status,
	         COUNT(*) as count
	       FROM orders
	       WHERE order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)
	       GROUP BY YEAR(order_date), WEEK(order_date, 1), status
	       ORDER BY week ASC, status ASC`,
	      [weeks]
	    );
	  },

	  async getOrderCountsByStatusAndDay(days = 31): Promise<Array<{ day: string; status: string; count: number }>> {
	    return executeQuery<{ day: string; status: string; count: number }>(
	      `SELECT
	         DATE_FORMAT(order_date, '%Y-%m-%d') as day,
	         status,
	         COUNT(*) as count
	       FROM orders
	       WHERE order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
	       GROUP BY DATE_FORMAT(order_date, '%Y-%m-%d'), status
	       ORDER BY day ASC, status ASC`,
	      [days]
	    );
	  },

  async getCostBreakdownByMonth(months = 12, categoryId?: string | null): Promise<Array<{ month: string; category_name: string; total_amount: number }>> {
    const params: Array<number | string> = [months];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND cc.id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ month: string; category_name: string; total_amount: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m') as month,
         cc.name as category_name,
         SUM(ci.amount) as total_amount
       FROM orders o
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
         ${categoryFilter}
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m'), cc.id, cc.name
       ORDER BY month ASC, cc.name ASC`,
      params
    );
  },

  async getCostBreakdownByMonthYoY(years = 3, categoryId?: string | null): Promise<Array<{ year: string; month_num: number; category_name: string; total_amount: number }>> {
    const params: Array<number | string> = [years];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND cc.id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ year: string; month_num: number; category_name: string; total_amount: number }>(
      `SELECT
         YEAR(o.order_date) as year,
         MONTH(o.order_date) as month_num,
         cc.name as category_name,
         SUM(ci.amount) as total_amount
       FROM orders o
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND o.order_date >= MAKEDATE(YEAR(CURDATE()) - ? + 1, 1)
         ${categoryFilter}
       GROUP BY YEAR(o.order_date), MONTH(o.order_date), cc.id, cc.name
       ORDER BY year ASC, month_num ASC, cc.name ASC`,
      params
    );
  },

  async getCostBreakdownByYear(years = 5, categoryId?: string | null): Promise<Array<{ year: string; category_name: string; total_amount: number }>> {
    const params: Array<number | string> = [years];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND cc.id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ year: string; category_name: string; total_amount: number }>(
      `SELECT
         YEAR(o.order_date) as year,
         cc.name as category_name,
         SUM(ci.amount) as total_amount
       FROM orders o
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? YEAR)
         ${categoryFilter}
       GROUP BY YEAR(o.order_date), cc.id, cc.name
       ORDER BY year ASC, cc.name ASC`,
      params
    );
  },

  async getCostBreakdownByWeek(weeks = 20, categoryId?: string | null): Promise<Array<{ week: string; category_name: string; total_amount: number }>> {
    const params: Array<number | string> = [weeks];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND cc.id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ week: string; category_name: string; total_amount: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%u') as week,
         cc.name as category_name,
         SUM(ci.amount) as total_amount
       FROM orders o
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)
         ${categoryFilter}
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%u'), cc.id, cc.name
       ORDER BY week ASC, cc.name ASC`,
      params
    );
  },

  async getCostBreakdownByDay(days = 31, categoryId?: string | null): Promise<Array<{ day: string; category_name: string; total_amount: number }>> {
    const params: Array<number | string> = [days];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND cc.id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ day: string; category_name: string; total_amount: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m-%d') as day,
         cc.name as category_name,
         SUM(ci.amount) as total_amount
       FROM orders o
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
         ${categoryFilter}
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m-%d'), cc.id, cc.name
       ORDER BY day ASC, cc.name ASC`,
      params
    );
  },

  async getOrdersByMonthAndStatus(month: string, status: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE DATE_FORMAT(o.order_date, '%Y-%m') = ?
         AND o.status = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [month, status]
    );
  },

  async getOrdersByYearAndCostCategory(year: string, categoryName: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT DISTINCT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND YEAR(o.order_date) = ?
         AND cc.name = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [year, categoryName]
    );
  },

  async getOrdersByMonthAndCostCategory(month: string, categoryName: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT DISTINCT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND DATE_FORMAT(o.order_date, '%Y-%m') = ?
         AND cc.name = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [month, categoryName]
    );
  },

  async getOrdersByWeekAndCostCategory(week: string, categoryName: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT DISTINCT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND DATE_FORMAT(o.order_date, '%Y-%u') = ?
         AND cc.name = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [week, categoryName]
    );
  },

  async getOrdersByDayAndCostCategory(day: string, categoryName: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT DISTINCT o.*, c.name as contact_name, c.city as contact_city, c.state as contact_state, c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       INNER JOIN cost_items ci ON o.id = ci.order_id
       INNER JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.status = 'complete'
         AND DATE_FORMAT(o.order_date, '%Y-%m-%d') = ?
         AND cc.name = ?
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [day, categoryName]
    );
  },

  async getOrdersByCostCategory(categoryId: string, limit = 50, offset = 0, sortField = 'order_date', sortDirection = 'desc'): Promise<OrderWithContact[]> {
    const orderByClause = buildOrderByClause(sortField, sortDirection);
    return executeQuery<OrderWithContact>(
      `SELECT DISTINCT o.*,
              c.name as contact_name,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              COALESCE(SUM(ci.amount), 0) as total_internal_cost
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       INNER JOIN cost_items ci ON o.id = ci.order_id
       WHERE ci.category_id = ?
       GROUP BY o.id, c.name, c.city, c.state, c.address, c.latitude, c.longitude
       ${orderByClause} LIMIT ? OFFSET ?`,
      [categoryId, limit, offset]
    );
  },

  async getOrdersByCostCategoryCount(categoryId: string): Promise<number> {
    const result = await getOne<{ count: number }>(
      `SELECT COUNT(DISTINCT o.id) as count
       FROM orders o
       INNER JOIN cost_items ci ON o.id = ci.order_id
       WHERE ci.category_id = ?`,
      [categoryId]
    );
    return result?.count || 0;
  },

  async getOrdersByAffiliateCode(
    affiliateCodeId: string,
    limit = 50,
    offset = 0,
    sortField = 'order_date',
    sortDirection = 'desc'
  ): Promise<OrderWithContact[]> {
    const orderByClause = buildOrderByClause(sortField, sortDirection);
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              COALESCE(MAX(CASE WHEN cc.name = 'Matt Profit' THEN ci.amount END), 0) as matt_profit_amount
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN cost_items ci ON o.id = ci.order_id
       LEFT JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE o.affiliate_code_id = ?
       GROUP BY o.id, c.name, c.city, c.state, c.address, c.latitude, c.longitude
       ${orderByClause} LIMIT ? OFFSET ?`,
      [affiliateCodeId, limit, offset]
    );
  },

  async getOrdersByAffiliateCodeCount(affiliateCodeId: string): Promise<number> {
    const result = await getOne<{ count: number }>(
      `SELECT COUNT(DISTINCT o.id) as count
       FROM orders o
       WHERE o.affiliate_code_id = ?`,
      [affiliateCodeId]
    );
    return result?.count || 0;
  },

	  async getWithItemsForUser(_id: string, _userId: string): Promise<OrderWithItems | null> {
	    const order = await getOne<OrderWithContact>(
	      `SELECT o.*, c.name as contact_name, c.email as contact_email, c.phone as contact_phone,
	              c.address as contact_address, c.city as contact_city, c.state as contact_state, c.zip as contact_zip
	       FROM orders o
	       LEFT JOIN contacts c ON o.contact_id = c.id
	       WHERE o.id = ? AND c.user_id = ?`,
	      [_id, _userId]
	    );

	    if (!order) return null;

	    const items = await executeQuery<OrderItemWithProduct>(
	      `SELECT oi.*, p.name as product_name, p.sku as product_sku, p.slug as product_slug
	       FROM order_items oi
	       LEFT JOIN products p ON oi.product_id = p.id
	       WHERE oi.order_id = ?
	       ORDER BY oi.created_at ASC`,
	      [_id]
	    );

	    const costItems = await executeQuery<CostItemWithCategory>(
	      `SELECT ci.*, cc.name as category_name
	       FROM cost_items ci
	       LEFT JOIN cost_categories cc ON ci.category_id = cc.id
	       WHERE ci.order_id = ?
	       ORDER BY ci.created_at ASC`,
	      [_id]
	    );

	    const payments = await executeQuery<Payment>(
	      `SELECT * FROM payments WHERE order_id = ? ORDER BY payment_date DESC, created_at DESC`,
	      [_id]
	    );

	    const total_paid = payments.reduce((sum, p) => sum + Number(p.amount), 0);
	    const balance_owed = Number(order.total) - total_paid;

	    return { ...order, items, costItems, payments, total_paid, balance_owed };
	  },

  async getWithItems(_id: string): Promise<OrderWithItems | null> {
    const order = await getOne<OrderWithContact>(
      `SELECT o.*, c.name as contact_name, c.email as contact_email, c.phone as contact_phone,
              c.address as contact_address, c.city as contact_city, c.state as contact_state, c.zip as contact_zip
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE o.id = ?`,
      [_id]
    );

    if (!order) return null;

    const items = await executeQuery<OrderItemWithProduct>(
      `SELECT oi.*, p.name as product_name, p.sku as product_sku, p.slug as product_slug
       FROM order_items oi
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE oi.order_id = ?
       ORDER BY oi.created_at ASC`,
      [_id]
    );

    const costItems = await executeQuery<CostItemWithCategory>(
      `SELECT ci.*, cc.name as category_name
       FROM cost_items ci
       LEFT JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE ci.order_id = ?
       ORDER BY ci.created_at ASC`,
      [_id]
    );

    const payments = await executeQuery<Payment>(
      `SELECT * FROM payments WHERE order_id = ? ORDER BY payment_date DESC, created_at DESC`,
      [_id]
    );

    const total_paid = payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const balance_owed = Number(order.total) - total_paid;

    return { ...order, items, costItems, payments, total_paid, balance_owed };
  },

  async create(data: Omit<Order, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO orders (contact_id, status, total, order_date, notes) VALUES (?, ?, ?, ?, ?)',
      [data.contact_id, data.status, data.total, data.order_date, data.notes || null]
    );

    const order = await getOne<{ id: string }>(
      'SELECT id FROM orders WHERE contact_id = ? AND total = ? ORDER BY created_at DESC LIMIT 1',
      [data.contact_id, data.total]
    );
    return order!.id;
  },

  async update(_id: string, _data: Partial<Omit<Order, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: any[] = [];

    if (_data.contact_id !== undefined) {
      fields.push('contact_id = ? ');
      values.push(_data.contact_id);
    }
    if (_data.warehouse_id !== undefined) {
      fields.push('warehouse_id = ? ');
      values.push(_data.warehouse_id);
    }
    if (_data.affiliate_code_id !== undefined) {
      fields.push('affiliate_code_id = ? ');
      values.push(_data.affiliate_code_id);
    }
    if (_data.status !== undefined) {
      fields.push('status = ?');
      values.push(_data.status);
    }
    if (_data.total !== undefined) {
      fields.push('total = ? ');
      values.push(_data.total);
    }
    if (_data.order_date !== undefined) {
      fields.push('order_date = ? ');
      values.push(_data.order_date);
    }
    if (_data.notes !== undefined) {
      fields.push('notes = ? ');
      values.push(_data.notes);
    }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE orders SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async updateTracking(id: string, data: { carrier_name: string | null; pro_number: string | null }): Promise<void> {
    await executeSingle(
      'UPDATE orders SET carrier_name = ?, pro_number = ? WHERE id = ?',
      [data.carrier_name || null, data.pro_number || null, id]
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM orders WHERE id = ? ', [_id]);
  },

  async bulkUpdateStatus(orderIds: string[], status: string): Promise<void> {
    if (orderIds.length === 0) return;

    const placeholders = orderIds.map(() => '?').join(',');
    await executeSingle(
      `UPDATE orders SET status = ? WHERE id IN (${placeholders})`,
      [status, ...orderIds]
    );
  },

  async deleteAll(): Promise<number> {
    const countResult = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM orders');
    const count = countResult?.count || 0;

    if (count > 0) {
      // Delete all order items first (due to foreign key constraints)
      await executeSingle('DELETE FROM order_items');
      // Then delete all orders
      await executeSingle('DELETE FROM orders');
    }

    return count;
  },

  // Units sold analytics methods
  async getUnitsSoldByMonthAndCategory(months = 12): Promise<Array<{ month: string; category: string; units_sold: number; order_count: number }>> {
    return executeQuery<{ month: string; category: string; units_sold: number; order_count: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m') as month,
         COALESCE(pc.name, 'Uncategorized') as category,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m'), COALESCE(pc.name, 'Uncategorized')
       ORDER BY month ASC, category ASC`,
      [months]
    );
  },

  async getUnitsSoldByMonthAndCategoryYoY(years = 3): Promise<Array<{ year: string; month_num: number; category: string; units_sold: number; order_count: number }>> {
    return executeQuery<{ year: string; month_num: number; category: string; units_sold: number; order_count: number }>(
      `SELECT
         YEAR(o.order_date) as year,
         MONTH(o.order_date) as month_num,
         COALESCE(pc.name, 'Uncategorized') as category,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE o.status = 'complete'
         AND o.order_date >= MAKEDATE(YEAR(CURDATE()) - ? + 1, 1)
       GROUP BY YEAR(o.order_date), MONTH(o.order_date), COALESCE(pc.name, 'Uncategorized')
       ORDER BY year ASC, month_num ASC, category ASC`,
      [years]
    );
  },

  async getUnitsSoldByYearAndCategory(years = 5): Promise<Array<{ year: string; category: string; units_sold: number; order_count: number }>> {
    return executeQuery<{ year: string; category: string; units_sold: number; order_count: number }>(
      `SELECT
         YEAR(o.order_date) as year,
         COALESCE(pc.name, 'Uncategorized') as category,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? YEAR)
       GROUP BY YEAR(o.order_date), COALESCE(pc.name, 'Uncategorized')
       ORDER BY year ASC, category ASC`,
      [years]
    );
  },

  async getUnitsSoldByWeekAndCategory(weeks = 20): Promise<Array<{ week: string; category: string; units_sold: number; order_count: number }>> {
    return executeQuery<{ week: string; category: string; units_sold: number; order_count: number }>(
      `SELECT
         CONCAT(YEAR(o.order_date), '-', LPAD(WEEK(o.order_date, 1), 2, '0')) as week,
         COALESCE(pc.name, 'Uncategorized') as category,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)
       GROUP BY YEAR(o.order_date), WEEK(o.order_date, 1), COALESCE(pc.name, 'Uncategorized')
       ORDER BY week ASC, category ASC`,
      [weeks]
    );
  },

  async getUnitsSoldByDayAndCategory(days = 31): Promise<Array<{ day: string; category: string; units_sold: number; order_count: number }>> {
    return executeQuery<{ day: string; category: string; units_sold: number; order_count: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m-%d') as day,
         COALESCE(pc.name, 'Uncategorized') as category,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m-%d'), COALESCE(pc.name, 'Uncategorized')
       ORDER BY day ASC, category ASC`,
      [days]
    );
  },

  async getUnitsSoldByMonthAndState(months = 12, categoryId?: string | null): Promise<Array<{ month: string; state: string; units_sold: number; order_count: number }>> {
    const params: Array<number | string> = [months];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ month: string; state: string; units_sold: number; order_count: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m') as month,
         COALESCE(c.state, 'Unknown') as state,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
         ${categoryFilter}
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m'), COALESCE(c.state, 'Unknown')
       ORDER BY month ASC, state ASC`,
      params
    );
  },

  async getUnitsSoldByWeekAndState(weeks = 20, categoryId?: string | null): Promise<Array<{ week: string; state: string; units_sold: number; order_count: number }>> {
    const params: Array<number | string> = [weeks];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ week: string; state: string; units_sold: number; order_count: number }>(
      `SELECT
         CONCAT(YEAR(o.order_date), '-', LPAD(WEEK(o.order_date, 1), 2, '0')) as week,
         COALESCE(c.state, 'Unknown') as state,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? WEEK)
         ${categoryFilter}
       GROUP BY YEAR(o.order_date), WEEK(o.order_date, 1), COALESCE(c.state, 'Unknown')
       ORDER BY week ASC, state ASC`,
      params
    );
  },

  async getUnitsSoldByDayAndState(days = 31, categoryId?: string | null): Promise<Array<{ day: string; state: string; units_sold: number; order_count: number }>> {
    const params: Array<number | string> = [days];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    return executeQuery<{ day: string; state: string; units_sold: number; order_count: number }>(
      `SELECT
         DATE_FORMAT(o.order_date, '%Y-%m-%d') as day,
         COALESCE(c.state, 'Unknown') as state,
         SUM(oi.quantity) as units_sold,
         COUNT(DISTINCT o.id) as order_count
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE o.status = 'complete'
         AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL ? DAY)
         ${categoryFilter}
       GROUP BY DATE_FORMAT(o.order_date, '%Y-%m-%d'), COALESCE(c.state, 'Unknown')
       ORDER BY day ASC, state ASC`,
      params
    );
  },

  // Methods for getting orders by time period and state (for modal functionality)
  async getOrdersByMonthAndState(month: string, state: string, categoryId?: string | null): Promise<OrderWithContact[]> {
    const params = [month, state];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE DATE_FORMAT(o.order_date, '%Y-%m') = ?
         AND COALESCE(c.state, 'Unknown') = ?
         AND o.status = 'complete'
         ${categoryFilter}
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      params
    );
  },

  async getOrdersByWeekAndState(week: string, state: string, categoryId?: string | null): Promise<OrderWithContact[]> {
    const params = [week, state];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    // Parse week format YYYY-WW
    const [year, weekNum] = week.split('-');

    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE YEAR(o.order_date) = ?
         AND WEEK(o.order_date, 1) = ?
         AND COALESCE(c.state, 'Unknown') = ?
         AND o.status = 'complete'
         ${categoryFilter}
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [year, weekNum, state, ...(categoryId ? [categoryId] : [])]
    );
  },

  async getOrdersByDayAndState(day: string, state: string, categoryId?: string | null): Promise<OrderWithContact[]> {
    const params = [day, state];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE DATE_FORMAT(o.order_date, '%Y-%m-%d') = ?
         AND COALESCE(c.state, 'Unknown') = ?
         AND o.status = 'complete'
         ${categoryFilter}
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      params
    );
  },

  async getOrdersByYearAndState(year: string, state: string, categoryId?: string | null): Promise<OrderWithContact[]> {
    const params = [year, state];
    let categoryFilter = '';

    if (categoryId) {
      categoryFilter = 'AND p.category_id = ?';
      params.push(categoryId);
    }

    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE YEAR(o.order_date) = ?
         AND COALESCE(c.state, 'Unknown') = ?
         AND o.status = 'complete'
         ${categoryFilter}
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      params
    );
  },

  async getOrdersByMonthAndCategory(month: string, category: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE DATE_FORMAT(o.order_date, '%Y-%m') = ?
         AND COALESCE(pc.name, 'Uncategorized') = ?
         AND o.status = 'complete'
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [month, category]
    );
  },

  async getOrdersByYearAndCategory(year: string, category: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE YEAR(o.order_date) = ?
         AND COALESCE(pc.name, 'Uncategorized') = ?
         AND o.status = 'complete'
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [year, category]
    );
  },

  async getOrdersByWeekAndCategory(week: string, category: string): Promise<OrderWithContact[]> {
    // Parse week format YYYY-WW
    const [year, weekNum] = week.split('-');

    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE YEAR(o.order_date) = ?
         AND WEEK(o.order_date, 1) = ?
         AND COALESCE(pc.name, 'Uncategorized') = ?
         AND o.status = 'complete'
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [year, weekNum, category]
    );
  },

  async getOrdersByDayAndCategory(day: string, category: string): Promise<OrderWithContact[]> {
    return executeQuery<OrderWithContact>(
      `SELECT o.*,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude,
              SUM(oi.quantity) as units_sold
       FROM orders o
       LEFT JOIN contacts c ON o.contact_id = c.id
       LEFT JOIN order_items oi ON o.id = oi.order_id
       LEFT JOIN products p ON oi.product_id = p.id
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE DATE_FORMAT(o.order_date, '%Y-%m-%d') = ?
         AND COALESCE(pc.name, 'Uncategorized') = ?
         AND o.status = 'complete'
       GROUP BY o.id, c.name, c.email, c.phone, c.city, c.state, c.address, c.latitude, c.longitude
       ORDER BY o.order_date DESC, o.created_at DESC`,
      [day, category]
    );
  }
};

// Order Item model
export const OrderItemModel = {
  async getByOrderId(orderId: string): Promise<OrderItemWithProduct[]> {
    return executeQuery<OrderItemWithProduct>(
      `SELECT oi.*, p.name as product_name, p.sku as product_sku
       FROM order_items oi
       LEFT JOIN products p ON oi.product_id = p.id
       WHERE oi.order_id = ?
       ORDER BY oi.created_at ASC`,
      [orderId]
    );
  },

  async create(data: Omit<OrderItem, 'id' | 'created_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO order_items (order_id, product_id, quantity, price, warehouse_id) VALUES (?, ?, ?, ?, ?)',
      [data.order_id, data.product_id, data.quantity, data.price, (data as any).warehouse_id || null]
    );

    const item = await getOne<{ id: string }>(
      'SELECT id FROM order_items WHERE order_id = ? AND product_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.order_id, data.product_id]
    );
    return item!.id;
  },

  async update(_id: string, _data: Partial<Omit<OrderItem, 'id' | 'order_id' | 'created_at'>>): Promise<void> {
    const fields = [] as string[];
    const values = [] as any[];

    if (_data.product_id !== undefined) {
      fields.push('product_id = ? ');
      values.push(_data.product_id);
    }
    if (_data.quantity !== undefined) {
      fields.push('quantity = ? ');
      values.push(_data.quantity);
    }
    if (_data.price !== undefined) {
      fields.push('price = ? ');
      values.push(_data.price);
    }
    if (( _data as any ).warehouse_id !== undefined) {
      fields.push('warehouse_id = ?');
      values.push((( _data as any ).warehouse_id) || null);
    }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE order_items SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM order_items WHERE id = ? ', [_id]);
  },

  async deleteByOrderId(orderId: string): Promise<void> {
    await executeSingle('DELETE FROM order_items WHERE order_id = ? ', [orderId]);
  }
};

// Cost Category model
export const CostCategoryModel = {
  async getAll(): Promise<CostCategory[]> {
    return executeQuery<CostCategory>(
      'SELECT * FROM cost_categories WHERE is_active = TRUE ORDER BY name ASC'
    );
  },

  async getAllIncludingInactive(): Promise<CostCategory[]> {
    return executeQuery<CostCategory>(
      'SELECT * FROM cost_categories ORDER BY is_active DESC, name ASC'
    );
  },

  async getById(_id: string): Promise<CostCategory | null> {
    return getOne<CostCategory>('SELECT * FROM cost_categories WHERE id = ?', [_id]);
  },

  async getByName(name: string): Promise<CostCategory | null> {
    return getOne<CostCategory>(
      'SELECT * FROM cost_categories WHERE LOWER(name) = LOWER(?) ORDER BY is_active DESC, created_at ASC LIMIT 1',
      [name]
    );
  },

  async create(data: Omit<CostCategory, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO cost_categories (name, description, is_active) VALUES (?, ?, ?)',
      [data.name, data.description || null, data.is_active]
    );

    const category = await getOne<{ id: string }>(
      'SELECT id FROM cost_categories WHERE name = ? ORDER BY created_at DESC LIMIT 1',
      [data.name]
    );
    return category!.id;
  },

  async update(_id: string, _data: Partial<Omit<CostCategory, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (_data.name !== undefined) {
      fields.push('name = ?');
      values.push(_data.name);
    }
    if (_data.description !== undefined) {
      fields.push('description = ?');
      values.push(_data.description);
    }
    if (_data.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(_data.is_active);
    }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE cost_categories SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM cost_categories WHERE id = ?', [_id]);
  },

  async getUsageStats(): Promise<Array<{ id: string; name: string; usage_count: number }>> {
    return executeQuery<{ id: string; name: string; usage_count: number }>(
      `SELECT cc.id, cc.name, COUNT(ci.id) as usage_count
       FROM cost_categories cc
       LEFT JOIN cost_items ci ON cc.id = ci.category_id
       GROUP BY cc.id, cc.name
       ORDER BY cc.name ASC`
    );
  }
};

// Cost Item model
export const CostItemModel = {
  async getByOrderId(orderId: string): Promise<CostItemWithCategory[]> {
    return executeQuery<CostItemWithCategory>(
      `SELECT ci.*, cc.name as category_name
       FROM cost_items ci
       LEFT JOIN cost_categories cc ON ci.category_id = cc.id
       WHERE ci.order_id = ?
       ORDER BY ci.created_at ASC`,
      [orderId]
    );
  },

	  async create(data: Omit<CostItem, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
	    await executeSingle(
	      'INSERT INTO cost_items (order_id, category_id, amount) VALUES (?, ?, ?)',
	      [data.order_id, data.category_id, data.amount]
	    );

	    // Best-effort fetch of the created row's id. In practice callers don't rely on the
	    // returned id, so avoid throwing if the lookup fails (e.g. due to rounding nuances).
	    const item = await getOne<{ id: string }>(
	      'SELECT id FROM cost_items WHERE order_id = ? AND category_id = ? ORDER BY created_at DESC LIMIT 1',
	      [data.order_id, data.category_id]
	    );
	    return item?.id || '';
	  },

  async update(_id: string, _data: Partial<Omit<CostItem, 'id' | 'order_id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (_data.category_id !== undefined) {
      fields.push('category_id = ?');
      values.push(_data.category_id);
    }
    if (_data.amount !== undefined) {
      fields.push('amount = ?');
      values.push(_data.amount);
    }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE cost_items SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM cost_items WHERE id = ?', [_id]);
  },

  async deleteByOrderId(orderId: string): Promise<void> {
    await executeSingle('DELETE FROM cost_items WHERE order_id = ?', [orderId]);
  }
};

// Order fulfillment model (shipments booked through fulfillment providers)
export interface OrderFulfillment {
  id: string;
  order_id: string;
  provider: string;
  status: string;
  carrier_name?: string | null;
  carrier_scac?: string | null;
  service_description?: string | null;
  price?: number | string | null;
  external_id?: string | null;
  bol_number?: string | null;
  pro_number?: string | null;
  pickup_number?: string | null;
  pickup_date?: string | null;
  details?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

function parseFulfillmentRow(row: OrderFulfillment): OrderFulfillment {
  if (row.details && typeof row.details === 'string') {
    try {
      row.details = JSON.parse(row.details);
    } catch {
      row.details = null;
    }
  }
  // DATE columns come back as local-midnight Date objects
  const pickup = row.pickup_date as unknown;
  if (pickup instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    row.pickup_date = `${pickup.getFullYear()}-${pad(pickup.getMonth() + 1)}-${pad(pickup.getDate())}`;
  }
  return row;
}

export const OrderFulfillmentModel = {
  async getByOrderId(orderId: string): Promise<OrderFulfillment[]> {
    const rows = await executeQuery<OrderFulfillment>(
      'SELECT * FROM order_fulfillments WHERE order_id = ? ORDER BY created_at DESC',
      [orderId]
    );
    return rows.map(parseFulfillmentRow);
  },

  async create(data: Omit<OrderFulfillment, 'id' | 'created_at' | 'updated_at'>): Promise<void> {
    await executeSingle(
      `INSERT INTO order_fulfillments
        (order_id, provider, status, carrier_name, carrier_scac, service_description, price,
         external_id, bol_number, pro_number, pickup_number, pickup_date, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.order_id,
        data.provider,
        data.status,
        data.carrier_name ?? null,
        data.carrier_scac ?? null,
        data.service_description ?? null,
        data.price ?? null,
        data.external_id ?? null,
        data.bol_number ?? null,
        data.pro_number ?? null,
        data.pickup_number ?? null,
        data.pickup_date ?? null,
        data.details ? JSON.stringify(data.details) : null,
      ]
    );
  },

  async updateTracking(id: string, data: { pro_number: string | null; status: string }): Promise<void> {
    await executeSingle(
      'UPDATE order_fulfillments SET pro_number = COALESCE(?, pro_number), status = ? WHERE id = ?',
      [data.pro_number || null, data.status, id]
    );
  },
};

// Payment model
export const PaymentModel = {
  async recordInvoiceCardPayment(data: {
    orderId: string;
    invoiceId: string;
    paymentIntentId: string;
    amountCents: number;
    feeCents: number;
    stripeFeeCents: number;
    paymentDate: string;
  }): Promise<void> {
    await withTransaction(async (connection) => {
      // Serialize webhook deliveries for an order before checking for duplicate payments.
      const [orders] = await connection.execute<(RowDataPacket & { status: string | null })[]>(
        'SELECT id, status FROM orders WHERE id = ? FOR UPDATE', [data.orderId]
      );
      if (!orders.length) throw new Error('Invoice payment order not found');

      const [existing] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM payments WHERE stripe_payment_intent_id = ?', [data.paymentIntentId]
      );
      if (existing.length) return;

      const [invoices] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM invoices WHERE id = ? AND order_id = ? FOR UPDATE',
        [data.invoiceId, data.orderId]
      );
      if (!invoices.length) throw new Error('Invoice payment invoice not found');

      const [items] = await connection.execute<(RowDataPacket & { price: string; quantity: number })[]>(
        'SELECT price, quantity FROM order_items WHERE order_id = ?', [data.orderId]
      );
      const [payments] = await connection.execute<(RowDataPacket & Payment)[]>(
        'SELECT * FROM payments WHERE order_id = ?', [data.orderId]
      );
      const subtotalCents = Math.round(items.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0) * 100);
      const previous = getInvoiceTotals({ payments });
      const totalCents = subtotalCents + previous.feeCents + data.feeCents;
      const paidCents = previous.paidCents + data.amountCents;

      await connection.execute(
        `INSERT INTO payments (order_id, payment_date, payment_type, amount, processing_fee, stripe_payment_intent_id, notes)
         VALUES (?, ?, 'Stripe', ?, ?, ?, ?)`,
        [data.orderId, data.paymentDate, data.amountCents / 100, data.feeCents / 100,
          data.paymentIntentId, `Invoice card payment - Payment ID: ${data.paymentIntentId}`]
      );
      // Completed orders already imply payment; don't move them back to Paid.
      const currentStatus = String(orders[0].status || '').toLowerCase();
      const markPaid = paidCents >= totalCents && !['complete', 'paid'].includes(currentStatus);
      await connection.execute(
        markPaid ? "UPDATE orders SET total = ?, status = 'Paid' WHERE id = ?" : 'UPDATE orders SET total = ? WHERE id = ?',
        [totalCents / 100, data.orderId]
      );

      if (data.stripeFeeCents > 0) {
        const [categories] = await connection.execute<(RowDataPacket & { id: string })[]>(
          "SELECT id FROM cost_categories WHERE LOWER(name) = 'stripe fee' ORDER BY is_active DESC, created_at ASC LIMIT 1"
        );
        let categoryId = categories[0]?.id;
        if (!categoryId) {
          const [ids] = await connection.execute<(RowDataPacket & { id: string })[]>('SELECT UUID() AS id');
          categoryId = ids[0].id;
          await connection.execute(
            "INSERT INTO cost_categories (id, name, is_active) VALUES (?, 'Stripe Fee', TRUE)", [categoryId]
          );
        }
        const [existingFees] = await connection.execute<(RowDataPacket & { id: string })[]>(
          'SELECT id FROM cost_items WHERE order_id = ? AND category_id = ? LIMIT 1', [data.orderId, categoryId]
        );
        if (existingFees.length) {
          await connection.execute(
            'UPDATE cost_items SET amount = amount + ? WHERE id = ?', [data.stripeFeeCents / 100, existingFees[0].id]
          );
        } else {
          await connection.execute(
            'INSERT INTO cost_items (order_id, category_id, amount) VALUES (?, ?, ?)',
            [data.orderId, categoryId, data.stripeFeeCents / 100]
          );
        }
      }
      await connection.execute(
        `UPDATE invoices SET amount = ?, status = CASE
           WHEN status = 'cancelled' THEN status
           WHEN ? >= ? THEN 'paid'
           WHEN status = 'paid' THEN 'pending'
           ELSE status END
         WHERE order_id = ?`,
        [totalCents / 100, paidCents, totalCents, data.orderId]
      );
    });
  },

  async getByOrderId(orderId: string): Promise<Payment[]> {
    return executeQuery<Payment>(
      `SELECT * FROM payments WHERE order_id = ? ORDER BY payment_date DESC, created_at DESC`,
      [orderId]
    );
  },

  async getById(id: string): Promise<Payment | null> {
    return getOne<Payment>('SELECT * FROM payments WHERE id = ?', [id]);
  },

  async create(data: Omit<Payment, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO payments (order_id, payment_date, payment_type, amount, notes) VALUES (?, ?, ?, ?, ?)',
      [data.order_id, data.payment_date, data.payment_type, data.amount, data.notes || null]
    );

    const payment = await getOne<{ id: string }>(
      'SELECT id FROM payments WHERE order_id = ? AND payment_date = ? AND amount = ? ORDER BY created_at DESC LIMIT 1',
      [data.order_id, data.payment_date, data.amount]
    );
    return payment!.id;
  },

  async update(id: string, data: Partial<Omit<Payment, 'id' | 'order_id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.payment_date !== undefined) {
      fields.push('payment_date = ?');
      values.push(data.payment_date);
    }
    if (data.payment_type !== undefined) {
      fields.push('payment_type = ?');
      values.push(data.payment_type);
    }
    if (data.amount !== undefined) {
      fields.push('amount = ?');
      values.push(data.amount);
    }
    if (data.notes !== undefined) {
      fields.push('notes = ?');
      values.push(data.notes);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE payments SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM payments WHERE id = ?', [id]);
  },

  async deleteByOrderId(orderId: string): Promise<void> {
    await executeSingle('DELETE FROM payments WHERE order_id = ?', [orderId]);
  },

  async getTotalByOrderId(orderId: string): Promise<number> {
    const result = await getOne<{ total: number }>(
      'SELECT COALESCE(SUM(amount), 0) as total FROM payments WHERE order_id = ?',
      [orderId]
    );
    return result?.total || 0;
  }
};

// Product Cost Breakdown model
export const ProductCostBreakdownModel = {
  async getByProductId(productId: string): Promise<ProductCostBreakdownWithCategory[]> {
    return executeQuery<ProductCostBreakdownWithCategory>(
      `SELECT pcb.*, cc.name as category_name
       FROM product_cost_breakdowns pcb
       LEFT JOIN cost_categories cc ON pcb.category_id = cc.id
       WHERE pcb.product_id = ?
       ORDER BY pcb.created_at ASC`,
      [productId]
    );
  },

  async create(data: Omit<ProductCostBreakdown, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO product_cost_breakdowns (product_id, category_id, calculation_type, value) VALUES (?, ?, ?, ?)',
      [data.product_id, data.category_id, data.calculation_type, data.value]
    );

    const breakdown = await getOne<{ id: string }>(
      'SELECT id FROM product_cost_breakdowns WHERE product_id = ? AND category_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.product_id, data.category_id]
    );
    return breakdown!.id;
  },

  async update(id: string, data: Partial<Omit<ProductCostBreakdown, 'id' | 'product_id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.category_id !== undefined) {
      fields.push('category_id = ?');
      values.push(data.category_id);
    }
    if (data.calculation_type !== undefined) {
      fields.push('calculation_type = ?');
      values.push(data.calculation_type);
    }
    if (data.value !== undefined) {
      fields.push('value = ?');
      values.push(data.value);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE product_cost_breakdowns SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM product_cost_breakdowns WHERE id = ?', [id]);
  },

  async deleteByProductId(productId: string): Promise<void> {
    await executeSingle('DELETE FROM product_cost_breakdowns WHERE product_id = ?', [productId]);
  },

  async calculateCostItems(productId: string, quantity: number, unitPrice: number): Promise<Array<{category_id: string, amount: number}>> {
    const breakdowns = await this.getByProductId(productId);
    const costItems = [];

    for (const breakdown of breakdowns) {
      let amount = 0;
      if (breakdown.calculation_type === 'percentage') {
        // Calculate percentage of total line item value (quantity * unit price)
        amount = (unitPrice * quantity * breakdown.value) / 100;
      } else {
        // Fixed amount per unit, multiplied by quantity
        amount = breakdown.value * quantity;
      }

      costItems.push({
        category_id: breakdown.category_id,
        amount: Math.round(amount * 100) / 100 // Round to 2 decimal places
      });
    }

    return costItems;
  }
};

// Inventory model
export interface Inventory {
  id: string;
  product_id: string;
  warehouse_id: string;
  quantity: number;
  min_quantity: number;
  created_at: string;
  updated_at: string;
}

export interface InventoryWithDetails extends Inventory {
  product_name?: string;
  product_sku?: string;
  warehouse_name?: string;
}

export const InventoryModel = {
  async getAll(limit = 50, offset = 0, warehouseId?: string, search?: string): Promise<InventoryWithDetails[]> {
    let query = `SELECT i.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name
                 FROM inventory i
                 LEFT JOIN products p ON i.product_id = p.id
                 LEFT JOIN warehouses w ON i.warehouse_id = w.id
                 WHERE 1=1`;
    const params: unknown[] = [];

    if (warehouseId) {
      query += ' AND i.warehouse_id = ?';
      params.push(warehouseId);
    }

    if (search) {
      query += ' AND (p.name LIKE ? OR p.sku LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    query += ' ORDER BY i.updated_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return executeQuery<InventoryWithDetails>(query, params);
  },

  async getCount(warehouseId?: string, search?: string): Promise<number> {
    let query = `SELECT COUNT(*) as count FROM inventory i
                 LEFT JOIN products p ON i.product_id = p.id
                 LEFT JOIN warehouses w ON i.warehouse_id = w.id
                 WHERE 1=1`;
    const params: unknown[] = [];

    if (warehouseId) {
      query += ' AND i.warehouse_id = ?';
      params.push(warehouseId);
    }

    if (search) {
      query += ' AND (p.name LIKE ? OR p.sku LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    const result = await getOne<{ count: number }>(query, params);
    return result?.count || 0;
  },

  async getById(_id: string): Promise<InventoryWithDetails | null> {
    return getOne<InventoryWithDetails>(
      `SELECT i.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name
       FROM inventory i
       LEFT JOIN products p ON i.product_id = p.id
       LEFT JOIN warehouses w ON i.warehouse_id = w.id
       WHERE i.id = ?`,
      [_id]
    );
  },

  async getByProductAndWarehouse(productId: string, warehouseId: string): Promise<Inventory | null> {
    return getOne<Inventory>(
      'SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ?',
      [productId, warehouseId]
    );
  },

  async getByProductId(productId: string): Promise<Inventory[]> {
    return executeQuery<Inventory>(
      'SELECT * FROM inventory WHERE product_id = ?',
      [productId]
    );
  },

  async getTotalQuantityByProductId(productId: string): Promise<number> {
    const result = await getOne<{ total_quantity: number }>(
      'SELECT COALESCE(SUM(quantity), 0) as total_quantity FROM inventory WHERE product_id = ?',
      [productId]
    );
    return result?.total_quantity || 0;
  },

  async create(data: Omit<Inventory, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO inventory (product_id, warehouse_id, quantity, min_quantity) VALUES (?, ?, ?, ?)',
      [data.product_id, data.warehouse_id, data.quantity, data.min_quantity]
    );

    const inventory = await getOne<{ id: string }>(
      'SELECT id FROM inventory WHERE product_id = ? AND warehouse_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.product_id, data.warehouse_id]
    );
    return inventory!.id;
  },

  async update(_id: string, _data: Partial<Omit<Inventory, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (_data.quantity !== undefined) {
      fields.push('quantity = ? ');
      values.push(_data.quantity);
    }
    if (_data.min_quantity !== undefined) {
      fields.push('min_quantity = ? ');
      values.push(_data.min_quantity);
    }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE inventory SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM inventory WHERE id = ? ', [_id]);
  },

  async getLowStock(limit = 10): Promise<InventoryWithDetails[]> {
    return executeQuery<InventoryWithDetails>(
      `SELECT i.*, p.name as product_name, p.sku as product_sku, w.name as warehouse_name
       FROM inventory i
       LEFT JOIN products p ON i.product_id = p.id
       LEFT JOIN warehouses w ON i.warehouse_id = w.id
       WHERE i.quantity <= i.min_quantity
       ORDER BY i.updated_at DESC LIMIT ?`,
      [limit]
    );
  },

  async adjustQuantity(_id: string, adjustment: number, _reason?: string): Promise<void> {
    await executeSingle(
      'UPDATE inventory SET quantity = quantity + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? ',
      [adjustment, _id]
    );
  }
};

// Warehouse model
export interface Warehouse {
  id: string;
  name: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  created_at: string;
  updated_at: string;
}

export const WarehouseModel = {
  async getAll(): Promise<Warehouse[]> {
    return executeQuery<Warehouse>('SELECT * FROM warehouses ORDER BY name');
  },

  async getById(_id: string): Promise<Warehouse | null> {
    return getOne<Warehouse>('SELECT * FROM warehouses WHERE id = ?', [_id]);
  },

  async create(_data: Omit<Warehouse, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO warehouses (name, address, city, state, zip) VALUES (?, ?, ?, ?, ?)',
      [_data.name, _data.address || null, _data.city || null, _data.state || null, _data.zip || null]
    );

    const warehouse = await getOne<{ id: string }>(
      'SELECT id FROM warehouses WHERE name = ? ORDER BY created_at DESC LIMIT 1',
      [_data.name]
    );
    return warehouse!.id;
  },

  async update(_id: string, _data: Partial<Omit<Warehouse, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (_data.name !== undefined) {
      fields.push('name = ? ');
      values.push(_data.name);
    }
    if (_data.address !== undefined) {
      fields.push('address = ? ');
      values.push(_data.address);
    }
    if (_data.city !== undefined) {
      fields.push('city = ? ');
      values.push(_data.city);
    }
    if (_data.state !== undefined) {
      fields.push('state = ?');
      values.push(_data.state);
    }
    if (_data.zip !== undefined) {
      fields.push('zip = ? ');
      values.push(_data.zip);
    }

    if (fields.length === 0) return;

    values.push(_id);
    await executeSingle(
      `UPDATE warehouses SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(_id: string): Promise<void> {
    await executeSingle('DELETE FROM warehouses WHERE id = ?', [_id]);
  }
};

// Role model
export interface Role {
  id: string;
  name: string;
  description?: string;
  created_at: string;
  updated_at: string;
}

export const RoleModel = {
  async getByName(name: string): Promise<Role | null> {
    return getOne<Role>('SELECT * FROM roles WHERE name = ? ', [name]);
  }
};

// Content Type model
export interface ContentType {
  id: string;
  name: string;
  description?: string;
  created_at: string;
}

// Affiliate Code model
export interface AffiliateCode {
  id: string;
  code: string;
  name?: string;
  discount_type: 'percentage' | 'fixed_amount';
  discount_value: number;
  is_active: boolean;
  expires_at?: string;
  usage_limit?: number;
  usage_count: number;
  created_at: string;
  updated_at: string;
}

// Site Settings model
export interface SiteSetting {
  id: string;
  setting_key: string;
  setting_value: string | null;
  setting_type: 'string' | 'number' | 'boolean' | 'json';
  description: string | null;
  is_public: boolean;
  created_at: string;
  updated_at: string;
}

export const SiteSettingsModel = {
  async getAll(): Promise<SiteSetting[]> {
    return executeQuery<SiteSetting>('SELECT * FROM site_settings ORDER BY setting_key');
  },

  async getPublic(): Promise<SiteSetting[]> {
    return executeQuery<SiteSetting>('SELECT * FROM site_settings WHERE is_public = TRUE ORDER BY setting_key');
  },

  async getByKey(key: string): Promise<SiteSetting | null> {
    return getOne<SiteSetting>('SELECT * FROM site_settings WHERE setting_key = ?', [key]);
  },

  async getValue(key: string): Promise<string | null> {
    const setting = await getOne<{ setting_value: string | null }>(
      'SELECT setting_value FROM site_settings WHERE setting_key = ?',
      [key]
    );
    return setting?.setting_value || null;
  },

  async setValue(key: string, value: string | null): Promise<void> {
    const existing = await this.getByKey(key);
    if (existing) {
      await executeSingle(
        'UPDATE site_settings SET setting_value = ?, updated_at = CURRENT_TIMESTAMP WHERE setting_key = ?',
        [value, key]
      );
    } else {
      await executeSingle(
        'INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?)',
        [key, value]
      );
    }
  },

  async create(data: Omit<SiteSetting, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO site_settings (setting_key, setting_value, setting_type, description, is_public) VALUES (?, ?, ?, ?, ?)',
      [data.setting_key, data.setting_value || null, data.setting_type, data.description || null, data.is_public]
    );

    const setting = await getOne<{ id: string }>(
      'SELECT id FROM site_settings WHERE setting_key = ? ORDER BY created_at DESC LIMIT 1',
      [data.setting_key]
    );
    return setting!.id;
  },

  async update(key: string, data: Partial<Omit<SiteSetting, 'id' | 'setting_key' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.setting_value !== undefined) {
      fields.push('setting_value = ?');
      values.push(data.setting_value);
    }
    if (data.setting_type !== undefined) {
      fields.push('setting_type = ?');
      values.push(data.setting_type);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      values.push(data.description);
    }
    if (data.is_public !== undefined) {
      fields.push('is_public = ?');
      values.push(data.is_public);
    }

    if (fields.length > 0) {
      fields.push('updated_at = CURRENT_TIMESTAMP');
      values.push(key);
      await executeSingle(
        `UPDATE site_settings SET ${fields.join(', ')} WHERE setting_key = ?`,
        values
      );
    }
  },

  async delete(key: string): Promise<void> {
    await executeSingle('DELETE FROM site_settings WHERE setting_key = ?', [key]);
  }
};

export const AffiliateCodeModel = {
  async getAll(limit = 50, offset = 0): Promise<AffiliateCode[]> {
    return executeQuery<AffiliateCode>(
      'SELECT * FROM affiliate_codes ORDER BY created_at DESC LIMIT ? OFFSET ?',
      [limit, offset]
    );
  },

  async getById(id: string): Promise<AffiliateCode | null> {
    return getOne<AffiliateCode>('SELECT * FROM affiliate_codes WHERE id = ?', [id]);
  },

  async getByCode(code: string): Promise<AffiliateCode | null> {
    return getOne<AffiliateCode>('SELECT * FROM affiliate_codes WHERE code = ?', [code]);
  },

  async validateCode(code: string): Promise<{ valid: boolean; affiliateCode?: AffiliateCode; reason?: string }> {
    const affiliateCode = await this.getByCode(code);

    if (!affiliateCode) {
      return { valid: false, reason: 'Affiliate code not found' };
    }

    if (!affiliateCode.is_active) {
      return { valid: false, reason: 'Affiliate code is inactive' };
    }

    // Check expiration
    if (affiliateCode.expires_at) {
      const expiryDate = new Date(affiliateCode.expires_at);
      if (expiryDate < new Date()) {
        return { valid: false, reason: 'Affiliate code has expired' };
      }
    }

    // Check usage limit
    if (affiliateCode.usage_limit && affiliateCode.usage_count >= affiliateCode.usage_limit) {
      return { valid: false, reason: 'Affiliate code usage limit reached' };
    }

    return { valid: true, affiliateCode };
  },

  async incrementUsage(id: string): Promise<void> {
    await executeSingle(
      'UPDATE affiliate_codes SET usage_count = usage_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [id]
    );
  },

  async create(data: Omit<AffiliateCode, 'id' | 'usage_count' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO affiliate_codes (code, name, discount_type, discount_value, is_active, expires_at, usage_limit) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [data.code, data.name || null, data.discount_type, data.discount_value, data.is_active, data.expires_at || null, data.usage_limit || null]
    );

    const affiliateCode = await getOne<{ id: string }>(
      'SELECT id FROM affiliate_codes WHERE code = ? ORDER BY created_at DESC LIMIT 1',
      [data.code]
    );
    return affiliateCode!.id;
  },

  async update(id: string, data: Partial<Omit<AffiliateCode, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.code !== undefined) {
      fields.push('code = ?');
      values.push(data.code);
    }
    if (data.name !== undefined) {
      fields.push('name = ?');
      values.push(data.name);
    }
    if (data.discount_type !== undefined) {
      fields.push('discount_type = ?');
      values.push(data.discount_type);
    }
    if (data.discount_value !== undefined) {
      fields.push('discount_value = ?');
      values.push(data.discount_value);
    }
    if (data.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(data.is_active);
    }
    if (data.expires_at !== undefined) {
      fields.push('expires_at = ?');
      values.push(data.expires_at);
    }
    if (data.usage_limit !== undefined) {
      fields.push('usage_limit = ?');
      values.push(data.usage_limit);
    }
    if (data.usage_count !== undefined) {
      fields.push('usage_count = ?');
      values.push(data.usage_count);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE affiliate_codes SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM affiliate_codes WHERE id = ?', [id]);
  },

  calculateDiscount(price: number, affiliateCode: AffiliateCode): number {
    if (affiliateCode.discount_type === 'percentage') {
      return Math.round((price * affiliateCode.discount_value / 100) * 100) / 100;
    } else {
      return Math.min(affiliateCode.discount_value, price); // Don't discount more than the price
    }
  },

  applyDiscount(price: number, affiliateCode: AffiliateCode): number {
    const discount = this.calculateDiscount(price, affiliateCode);
    return Math.max(0, price - discount); // Ensure price doesn't go below 0
  }
};

export const ContentTypeModel = {
  async getAll(): Promise<ContentType[]> {
    return executeQuery<ContentType>(
      'SELECT * FROM content_types WHERE name NOT IN (?, ?, ?) ORDER BY name',
      ['faq', 'product', 'service']
    );
  },

  async getById(id: string): Promise<ContentType | null> {
    return getOne<ContentType>('SELECT * FROM content_types WHERE id = ?', [id]);
  },

  async getByName(name: string): Promise<ContentType | null> {
    return getOne<ContentType>('SELECT * FROM content_types WHERE name = ?', [name]);
  }
};

// Content model
export interface Content {
  id: string;
  title: string;
  slug: string;
  content?: string;
  content_mode: 'rich_text' | 'blocks';
  image_url?: string;
  type_id: string;
  published: boolean;
  published_date?: string;
  author_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ContentWithDetails extends Content {
  type_name?: string;
  author_name?: string;
}

// Block Types
export interface BlockType {
  id: string;
  name: string;
  display_name: string;
  description?: string;
  icon?: string;
  schema_config?: any;
  created_at: string;
}

// Content Blocks
export interface ContentBlock {
  id: string;
  content_id: string;
  block_type_id: string;
  block_order: number;
  configuration: any;
  created_at: string;
  updated_at: string;
}

export interface ContentBlockWithType extends ContentBlock {
  block_type_name?: string;
  block_type_display_name?: string;
  block_type_icon?: string;
}

// Block Configuration Types
export interface HeroBlockConfig {
  title: string;
  subtitle?: string;
  backgroundImage?: string;
  textAlign?: 'left' | 'center' | 'right';
}

export interface CardGridBlockConfig {
  title?: string;
  subtitle?: string;
  columns?: number;
  cards: Array<{
    image?: string;
    title: string;
    description?: string;
    link?: string;
    linkText?: string;
  }>;
}

export interface TextBlockConfig {
  content: string;
  textAlign?: 'left' | 'center' | 'right';
}

export interface ImageBlockConfig {
  image: string;
  caption?: string;
  alt?: string;
  size?: 'small' | 'medium' | 'large' | 'full';
}

export interface VideoBlockConfig {
  url: string;
  title?: string;
  description?: string;
  autoplay?: boolean;
}

export const ContentModel = {
  async getAll(limit = 50, offset = 0): Promise<ContentWithDetails[]> {
    return executeQuery<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getByType(typeId: string, limit = 50, offset = 0): Promise<ContentWithDetails[]> {
    return executeQuery<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       WHERE c.type_id = ?
       ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`,
      [typeId, limit, offset]
    );
  },

  async getPublished(limit = 50, offset = 0): Promise<ContentWithDetails[]> {
    return executeQuery<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       WHERE c.published = TRUE
       ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getPublishedByType(typeId: string, limit = 50, offset = 0): Promise<ContentWithDetails[]> {
    return executeQuery<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       WHERE c.published = TRUE AND c.type_id = ?
       ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`,
      [typeId, limit, offset]
    );
  },

  async getById(id: string): Promise<ContentWithDetails | null> {
    return getOne<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       WHERE c.id = ?`,
      [id]
    );
  },

  async getBySlug(slug: string): Promise<ContentWithDetails | null> {
    return getOne<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       WHERE c.slug = ?`,
      [slug]
    );
  },

  async search(query: string, limit = 50, offset = 0): Promise<ContentWithDetails[]> {
    const searchTerm = `%${query}%`;
    return executeQuery<ContentWithDetails>(
      `SELECT c.*, ct.name as type_name,
       CONCAT(p.first_name, ' ', p.last_name) as author_name
       FROM content c
       LEFT JOIN content_types ct ON c.type_id = ct.id
       LEFT JOIN profiles p ON c.author_id = p.id
       WHERE c.title LIKE ? OR c.content LIKE ?
       ORDER BY c.updated_at DESC LIMIT ? OFFSET ?`,
      [searchTerm, searchTerm, limit, offset]
    );
  },

  async create(data: Omit<Content, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO content (title, slug, content, content_mode, image_url, type_id, published, published_date, author_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data.title, data.slug, data.content || null, data.content_mode || 'rich_text', data.image_url || null, data.type_id, data.published, data.published_date || null, data.author_id || null]
    );

    const content = await getOne<{ id: string }>(
      'SELECT id FROM content WHERE slug = ? ORDER BY created_at DESC LIMIT 1',
      [data.slug]
    );
    return content!.id;
  },

  async update(id: string, data: Partial<Omit<Content, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (data.title !== undefined) {
      fields.push('title = ?');
      values.push(data.title);
    }
    if (data.slug !== undefined) {
      fields.push('slug = ?');
      values.push(data.slug);
    }
    if (data.content !== undefined) {
      fields.push('content = ?');
      values.push(data.content || null);
    }
    if (data.content_mode !== undefined) {
      fields.push('content_mode = ?');
      values.push(data.content_mode);
    }
    if (data.image_url !== undefined) {
      fields.push('image_url = ?');
      values.push(data.image_url || null);
    }
    if (data.type_id !== undefined) {
      fields.push('type_id = ?');
      values.push(data.type_id);
    }
    if (data.published !== undefined) {
      fields.push('published = ?');
      values.push(data.published);
    }
    if (data.published_date !== undefined) {
      fields.push('published_date = ?');
      values.push(data.published_date || null);
    }
    if (data.author_id !== undefined) {
      fields.push('author_id = ?');
      values.push(data.author_id || null);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE content SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM content WHERE id = ?', [id]);
  },

  async getCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM content');
    return result?.count || 0;
  },

  async getCountByType(typeId: string): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM content WHERE type_id = ?', [typeId]);
    return result?.count || 0;
  },

  async getPublishedCountByType(typeId: string): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM content WHERE published = TRUE AND type_id = ?', [typeId]);
    return result?.count || 0;
  },

  async getPublishedCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM content WHERE published = TRUE');
    return result?.count || 0;
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM content WHERE id = ?', [id]);
  }
};

// Block Types model
export const BlockTypeModel = {
  async getAll(): Promise<BlockType[]> {
    return executeQuery<BlockType>(
      'SELECT * FROM block_types ORDER BY display_name'
    );
  },

  async getById(id: string): Promise<BlockType | null> {
    return getOne<BlockType>('SELECT * FROM block_types WHERE id = ?', [id]);
  },

  async getByName(name: string): Promise<BlockType | null> {
    return getOne<BlockType>('SELECT * FROM block_types WHERE name = ?', [name]);
  }
};

// Helper function to parse configuration JSON
function parseBlockConfiguration(block: any): ContentBlockWithType {
  if (block.configuration && typeof block.configuration === 'string') {
    try {
      block.configuration = JSON.parse(block.configuration);
    } catch (e) {
      console.error('Failed to parse block configuration JSON:', e);
      block.configuration = {};
    }
  }
  return block;
}

// Content Blocks model
export const ContentBlockModel = {
  async getByContentId(contentId: string): Promise<ContentBlockWithType[]> {
    const blocks = await executeQuery<ContentBlockWithType>(
      `SELECT cb.*, bt.name as block_type_name, bt.display_name as block_type_display_name, bt.icon as block_type_icon
       FROM content_blocks cb
       LEFT JOIN block_types bt ON cb.block_type_id = bt.id
       WHERE cb.content_id = ?
       ORDER BY cb.block_order ASC`,
      [contentId]
    );

    // Parse configuration JSON for each block
    return blocks.map(parseBlockConfiguration);
  },

  async getById(id: string): Promise<ContentBlockWithType | null> {
    const block = await getOne<ContentBlockWithType>(
      `SELECT cb.*, bt.name as block_type_name, bt.display_name as block_type_display_name, bt.icon as block_type_icon
       FROM content_blocks cb
       LEFT JOIN block_types bt ON cb.block_type_id = bt.id
       WHERE cb.id = ?`,
      [id]
    );

    return block ? parseBlockConfiguration(block) : null;
  },

  async create(data: Omit<ContentBlock, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO content_blocks (content_id, block_type_id, block_order, configuration) VALUES (?, ?, ?, ?)',
      [data.content_id, data.block_type_id, data.block_order, JSON.stringify(data.configuration)]
    );

    const block = await getOne<{ id: string }>(
      'SELECT id FROM content_blocks WHERE content_id = ? AND block_order = ? ORDER BY created_at DESC LIMIT 1',
      [data.content_id, data.block_order]
    );
    return block!.id;
  },

  async update(id: string, data: Partial<Omit<ContentBlock, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (data.block_type_id !== undefined) {
      fields.push('block_type_id = ?');
      values.push(data.block_type_id);
    }
    if (data.block_order !== undefined) {
      fields.push('block_order = ?');
      values.push(data.block_order);
    }
    if (data.configuration !== undefined) {
      fields.push('configuration = ?');
      values.push(JSON.stringify(data.configuration));
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE content_blocks SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM content_blocks WHERE id = ?', [id]);
  },

  async reorderBlocks(contentId: string, blockIds: string[]): Promise<void> {
    // Update block order for all blocks in the content
    for (let i = 0; i < blockIds.length; i++) {
      await executeSingle(
        'UPDATE content_blocks SET block_order = ? WHERE id = ? AND content_id = ?',
        [i, blockIds[i], contentId]
      );
    }
  },

  async deleteByContentId(contentId: string): Promise<void> {
    await executeSingle('DELETE FROM content_blocks WHERE content_id = ?', [contentId]);
  }
};

// Listing Platform Model
// Platform Credentials Model
export const PlatformCredentialsModel = {
  async getByUserAndPlatform(userId: string, platformId: string): Promise<PlatformCredentials | null> {
    const result = await getOne<PlatformCredentials>(
      'SELECT * FROM platform_credentials WHERE user_id = ? AND platform_id = ? AND is_active = TRUE',
      [userId, platformId]
    );

    if (result) {
      console.log('Raw credentials from DB:', typeof result.credentials, result.credentials);

      // If credentials is a string, parse it
      if (typeof result.credentials === 'string') {
        try {
          result.credentials = JSON.parse(result.credentials);
          console.log('Parsed credentials:', result.credentials);
        } catch (e) {
          console.error('Failed to parse credentials JSON:', e);
        }
      }
    }

    return result;
  },

  async create(data: Omit<PlatformCredentials, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO platform_credentials (platform_id, user_id, credential_type, credentials, is_active, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [data.platform_id, data.user_id, data.credential_type, JSON.stringify(data.credentials), data.is_active, data.expires_at || null]
    );

    const credential = await getOne<{ id: string }>(
      'SELECT id FROM platform_credentials WHERE user_id = ? AND platform_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.user_id, data.platform_id]
    );
    return credential!.id;
  },

  async update(userId: string, platformId: string, data: Partial<Omit<PlatformCredentials, 'id' | 'user_id' | 'platform_id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.credential_type !== undefined) {
      fields.push('credential_type = ?');
      values.push(data.credential_type);
    }
    if (data.credentials !== undefined) {
      fields.push('credentials = ?');
      values.push(JSON.stringify(data.credentials));
    }
    if (data.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(data.is_active);
    }
    if (data.expires_at !== undefined) {
      fields.push('expires_at = ?');
      values.push(data.expires_at || null);
    }

    if (fields.length > 0) {
      values.push(userId, platformId);
      await executeSingle(
        `UPDATE platform_credentials SET ${fields.join(', ')} WHERE user_id = ? AND platform_id = ?`,
        values
      );
    }
  },

  async upsert(data: Omit<PlatformCredentials, 'id' | 'created_at' | 'updated_at'>): Promise<void> {
    const existing = await this.getByUserAndPlatform(data.user_id, data.platform_id);
    if (existing) {
      await this.update(data.user_id, data.platform_id, {
        credential_type: data.credential_type,
        credentials: data.credentials,
        is_active: data.is_active,
        expires_at: data.expires_at
      });
    } else {
      await this.create(data);
    }
  },

  async delete(userId: string, platformId: string): Promise<void> {
    await executeSingle('DELETE FROM platform_credentials WHERE user_id = ? AND platform_id = ?', [userId, platformId]);
  }
};

export const ListingPlatformModel = {
  async getAll(): Promise<ListingPlatform[]> {
    return executeQuery<ListingPlatform>(
      'SELECT * FROM listing_platforms ORDER BY display_name ASC',
      []
    );
  },

  async getActive(): Promise<ListingPlatform[]> {
    return executeQuery<ListingPlatform>(
      'SELECT * FROM listing_platforms WHERE is_active = TRUE ORDER BY display_name ASC',
      []
    );
  },

  async getById(id: string): Promise<ListingPlatform | null> {
    return getOne<ListingPlatform>('SELECT * FROM listing_platforms WHERE id = ?', [id]);
  },

  async getByName(name: string): Promise<ListingPlatform | null> {
    return getOne<ListingPlatform>('SELECT * FROM listing_platforms WHERE name = ?', [name]);
  },

  async create(data: Omit<ListingPlatform, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO listing_platforms (name, display_name, api_endpoint, requires_auth, is_active, configuration) VALUES (?, ?, ?, ?, ?, ?)',
      [data.name, data.display_name, data.api_endpoint || null, data.requires_auth, data.is_active, JSON.stringify(data.configuration)]
    );

    const platform = await getOne<{ id: string }>(
      'SELECT id FROM listing_platforms WHERE name = ? ORDER BY created_at DESC LIMIT 1',
      [data.name]
    );
    return platform!.id;
  },

  async update(id: string, data: Partial<Omit<ListingPlatform, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.name !== undefined) {
      fields.push('name = ?');
      values.push(data.name);
    }
    if (data.display_name !== undefined) {
      fields.push('display_name = ?');
      values.push(data.display_name);
    }
    if (data.api_endpoint !== undefined) {
      fields.push('api_endpoint = ?');
      values.push(data.api_endpoint || null);
    }
    if (data.requires_auth !== undefined) {
      fields.push('requires_auth = ?');
      values.push(data.requires_auth);
    }
    if (data.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(data.is_active);
    }
    if (data.configuration !== undefined) {
      fields.push('configuration = ?');
      values.push(typeof data.configuration === 'string' ? data.configuration : JSON.stringify(data.configuration));
    }

    if (fields.length > 0) {
      values.push(id);
      await executeSingle(
        `UPDATE listing_platforms SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
    }
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM listing_platforms WHERE id = ?', [id]);
  }
};

// Listing Template Model
export const ListingTemplateModel = {
  async getAll(): Promise<ListingTemplateWithPlatform[]> {
    return executeQuery<ListingTemplateWithPlatform>(
      `SELECT lt.*, lp.name as platform_name, lp.display_name as platform_display_name
       FROM listing_templates lt
       LEFT JOIN listing_platforms lp ON lt.platform_id = lp.id
       ORDER BY lp.display_name ASC, lt.name ASC`,
      []
    );
  },

  async getByPlatformId(platformId: string): Promise<ListingTemplateWithPlatform[]> {
    return executeQuery<ListingTemplateWithPlatform>(
      `SELECT lt.*, lp.name as platform_name, lp.display_name as platform_display_name
       FROM listing_templates lt
       LEFT JOIN listing_platforms lp ON lt.platform_id = lp.id
       WHERE lt.platform_id = ? AND lt.is_active = TRUE
       ORDER BY lt.is_default DESC, lt.name ASC`,
      [platformId]
    );
  },

  async getById(id: string): Promise<ListingTemplateWithPlatform | null> {
    return getOne<ListingTemplateWithPlatform>(
      `SELECT lt.*, lp.name as platform_name, lp.display_name as platform_display_name
       FROM listing_templates lt
       LEFT JOIN listing_platforms lp ON lt.platform_id = lp.id
       WHERE lt.id = ?`,
      [id]
    );
  },

  async getDefaultByPlatformId(platformId: string): Promise<ListingTemplateWithPlatform | null> {
    return getOne<ListingTemplateWithPlatform>(
      `SELECT lt.*, lp.name as platform_name, lp.display_name as platform_display_name
       FROM listing_templates lt
       LEFT JOIN listing_platforms lp ON lt.platform_id = lp.id
       WHERE lt.platform_id = ? AND lt.is_default = TRUE AND lt.is_active = TRUE`,
      [platformId]
    );
  },

  async create(data: Omit<ListingTemplate, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO listing_templates (platform_id, name, title_template, description_template, category_mapping, price_adjustment_type, price_adjustment_value, shipping_template, is_default, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        data.platform_id,
        data.name,
        data.title_template || null,
        data.description_template || null,
        JSON.stringify(data.category_mapping),
        data.price_adjustment_type,
        data.price_adjustment_value,
        data.shipping_template ? JSON.stringify(data.shipping_template) : null,
        data.is_default,
        data.is_active
      ]
    );

    const template = await getOne<{ id: string }>(
      'SELECT id FROM listing_templates WHERE platform_id = ? AND name = ? ORDER BY created_at DESC LIMIT 1',
      [data.platform_id, data.name]
    );
    return template!.id;
  },

  async update(id: string, data: Partial<Omit<ListingTemplate, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.name !== undefined) {
      fields.push('name = ?');
      values.push(data.name);
    }
    if (data.title_template !== undefined) {
      fields.push('title_template = ?');
      values.push(data.title_template || null);
    }
    if (data.description_template !== undefined) {
      fields.push('description_template = ?');
      values.push(data.description_template || null);
    }
    if (data.category_mapping !== undefined) {
      fields.push('category_mapping = ?');
      values.push(JSON.stringify(data.category_mapping));
    }
    if (data.price_adjustment_type !== undefined) {
      fields.push('price_adjustment_type = ?');
      values.push(data.price_adjustment_type);
    }
    if (data.price_adjustment_value !== undefined) {
      fields.push('price_adjustment_value = ?');
      values.push(data.price_adjustment_value);
    }
    if (data.shipping_template !== undefined) {
      fields.push('shipping_template = ?');
      values.push(data.shipping_template ? JSON.stringify(data.shipping_template) : null);
    }
    if (data.is_default !== undefined) {
      fields.push('is_default = ?');
      values.push(data.is_default);
    }
    if (data.is_active !== undefined) {
      fields.push('is_active = ?');
      values.push(data.is_active);
    }

    if (fields.length > 0) {
      values.push(id);
      await executeSingle(
        `UPDATE listing_templates SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
    }
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM listing_templates WHERE id = ?', [id]);
  }
};

// Product Listing Model
export const ProductListingModel = {
  async getAll(limit = 50, offset = 0): Promise<ProductListingWithDetails[]> {
    return executeQuery<ProductListingWithDetails>(
      `SELECT pl.*, p.name as product_name, p.sku as product_sku,
              lp.name as platform_name, lp.display_name as platform_display_name,
              lt.name as template_name
       FROM product_listings pl
       LEFT JOIN products p ON pl.product_id = p.id
       LEFT JOIN listing_platforms lp ON pl.platform_id = lp.id
       LEFT JOIN listing_templates lt ON pl.template_id = lt.id
       ORDER BY pl.created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getByProductId(productId: string): Promise<ProductListingWithDetails[]> {
    return executeQuery<ProductListingWithDetails>(
      `SELECT pl.*, p.name as product_name, p.sku as product_sku,
              lp.name as platform_name, lp.display_name as platform_display_name,
              lt.name as template_name
       FROM product_listings pl
       LEFT JOIN products p ON pl.product_id = p.id
       LEFT JOIN listing_platforms lp ON pl.platform_id = lp.id
       LEFT JOIN listing_templates lt ON pl.template_id = lt.id
       WHERE pl.product_id = ?
       ORDER BY lp.display_name ASC`,
      [productId]
    );
  },

  async getByPlatformId(platformId: string): Promise<ProductListingWithDetails[]> {
    return executeQuery<ProductListingWithDetails>(
      `SELECT pl.*, p.name as product_name, p.sku as product_sku,
              lp.name as platform_name, lp.display_name as platform_display_name,
              lt.name as template_name
       FROM product_listings pl
       LEFT JOIN products p ON pl.product_id = p.id
       LEFT JOIN listing_platforms lp ON pl.platform_id = lp.id
       LEFT JOIN listing_templates lt ON pl.template_id = lt.id
       WHERE pl.platform_id = ?
       ORDER BY pl.created_at DESC`,
      [platformId]
    );
  },

  async getById(id: string): Promise<ProductListingWithDetails | null> {
    return getOne<ProductListingWithDetails>(
      `SELECT pl.*, p.name as product_name, p.sku as product_sku,
              lp.name as platform_name, lp.display_name as platform_display_name,
              lt.name as template_name
       FROM product_listings pl
       LEFT JOIN products p ON pl.product_id = p.id
       LEFT JOIN listing_platforms lp ON pl.platform_id = lp.id
       LEFT JOIN listing_templates lt ON pl.template_id = lt.id
       WHERE pl.id = ?`,
      [id]
    );
  },

  async getByProductAndPlatform(productId: string, platformId: string): Promise<ProductListingWithDetails | null> {
    return getOne<ProductListingWithDetails>(
      `SELECT pl.*, p.name as product_name, p.sku as product_sku,
              lp.name as platform_name, lp.display_name as platform_display_name,
              lt.name as template_name
       FROM product_listings pl
       LEFT JOIN products p ON pl.product_id = p.id
       LEFT JOIN listing_platforms lp ON pl.platform_id = lp.id
       LEFT JOIN listing_templates lt ON pl.template_id = lt.id
       WHERE pl.product_id = ? AND pl.platform_id = ?`,
      [productId, platformId]
    );
  },

  async create(data: Omit<ProductListing, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO product_listings (product_id, platform_id, template_id, external_listing_id, title, description, price, status, listing_url, error_message, auto_sync) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        data.product_id,
        data.platform_id,
        data.template_id || null,
        data.external_listing_id || null,
        data.title || null,
        data.description || null,
        data.price || null,
        data.status,
        data.listing_url || null,
        data.error_message || null,
        data.auto_sync
      ]
    );

    const listing = await getOne<{ id: string }>(
      'SELECT id FROM product_listings WHERE product_id = ? AND platform_id = ? ORDER BY created_at DESC LIMIT 1',
      [data.product_id, data.platform_id]
    );
    return listing!.id;
  },

  async update(id: string, data: Partial<Omit<ProductListing, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields = [];
    const values = [];

    if (data.template_id !== undefined) {
      fields.push('template_id = ?');
      values.push(data.template_id || null);
    }
    if (data.external_listing_id !== undefined) {
      fields.push('external_listing_id = ?');
      values.push(data.external_listing_id || null);
    }
    if (data.title !== undefined) {
      fields.push('title = ?');
      values.push(data.title || null);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      values.push(data.description || null);
    }
    if (data.price !== undefined) {
      fields.push('price = ?');
      values.push(data.price || null);
    }
    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
    }
    if (data.listing_url !== undefined) {
      fields.push('listing_url = ?');
      values.push(data.listing_url || null);
    }
    if (data.error_message !== undefined) {
      fields.push('error_message = ?');
      values.push(data.error_message || null);
    }
    if (data.auto_sync !== undefined) {
      fields.push('auto_sync = ?');
      values.push(data.auto_sync);
    }

    // Always update last_sync_at when updating
    fields.push('last_sync_at = CURRENT_TIMESTAMP');

    if (fields.length > 0) {
      values.push(id);
      await executeSingle(
        `UPDATE product_listings SET ${fields.join(', ')} WHERE id = ?`,
        values
      );
    }
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM product_listings WHERE id = ?', [id]);
  },

  async getCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM product_listings');
    return result?.count || 0;
  },

  async getCountByStatus(status: string): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM product_listings WHERE status = ?', [status]);
    return result?.count || 0;
  },

  /**
   * Active products with stock, recent sales and their manually posted listing state
   * on each platform, for the Listing Studio.
   */
  async getStudioProducts(platformIds: string[]): Promise<ListingStudioProductRow[]> {
    const products = await executeQuery<Omit<ListingStudioProductRow, 'listings'>>(
      `SELECT p.id, p.name, p.sku, p.slug, p.price, p.pallet_quantity, p.pallet_pricing, p.is_bundle,
              pc.name AS category_name,
              (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id
               ORDER BY pi.sort_order ASC, pi.created_at ASC LIMIT 1) AS first_image_url,
              (SELECT COALESCE(SUM(i.quantity), 0) FROM inventory i WHERE i.product_id = p.id) AS stock_quantity,
              (SELECT COALESCE(SUM(oi.quantity * oi.price), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE oi.product_id = p.id AND LOWER(o.status) <> 'cancelled'
                 AND o.order_date >= DATE_SUB(CURDATE(), INTERVAL 180 DAY)) AS revenue_180d
       FROM products p
       LEFT JOIN product_categories pc ON p.category_id = pc.id
       WHERE p.is_active = TRUE
       ORDER BY p.name ASC`
    );
    if (!products.length || !platformIds.length) {
      return products.map(p => ({ ...p, listings: [] }));
    }

    const listings = await executeQuery<ListingStudioProductRow['listings'][number] & { product_id: string }>(
      `SELECT pl.product_id, pl.platform_id, pl.status, pl.listing_url, pl.last_sync_at
       FROM product_listings pl
       WHERE pl.platform_id IN (${platformIds.map(() => '?').join(', ')})`,
      platformIds
    );
    const byProduct = new Map<string, ListingStudioProductRow['listings']>();
    for (const { product_id, ...listing } of listings) {
      byProduct.set(product_id, [...(byProduct.get(product_id) || []), listing]);
    }
    return products.map(p => ({ ...p, listings: byProduct.get(p.id) || [] }));
  },

  /** Record a listing posted (or renewed/ended) by hand on an external platform. */
  async recordManualListing(data: {
    product_id: string;
    platform_id: string;
    status: 'active' | 'ended';
    listing_url?: string;
    title?: string;
    description?: string;
    price?: number;
  }): Promise<string> {
    const existing = await this.getByProductAndPlatform(data.product_id, data.platform_id);
    const fields = {
      status: data.status,
      // Manually posted listings must not be pushed by the API sync jobs.
      auto_sync: false,
      ...(data.listing_url !== undefined && { listing_url: data.listing_url }),
      ...(data.title !== undefined && { title: data.title }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.price !== undefined && { price: data.price }),
    };
    if (existing) {
      await this.update(existing.id, fields);
      return existing.id;
    }
    const id = await this.create({ product_id: data.product_id, platform_id: data.platform_id, ...fields });
    await this.update(id, {});
    return id;
  }
};

export interface ListingStudioProductRow {
  id: string;
  name: string;
  sku: string;
  slug: string | null;
  price: number;
  pallet_quantity: number | null;
  pallet_pricing: unknown;
  is_bundle: number | boolean;
  category_name: string | null;
  first_image_url: string | null;
  stock_quantity: number;
  revenue_180d: number;
  listings: Array<{
    platform_id: string;
    status: ProductListing['status'];
    listing_url: string | null;
    last_sync_at: string | null;
  }>;
}

// Email Communication Model
export const EmailCommunicationModel = {
  async getByContactId(contactId: string, limit = 50, offset = 0): Promise<EmailCommunication[]> {
    return executeQuery<EmailCommunication>(
      'SELECT * FROM email_communications WHERE contact_id = ? ORDER BY sent_at DESC LIMIT ? OFFSET ?',
      [contactId, limit, offset]
    );
  },

  async getById(id: string): Promise<EmailCommunication | null> {
    return getOne<EmailCommunication>('SELECT * FROM email_communications WHERE id = ?', [id]);
  },

  async create(data: Omit<EmailCommunication, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO email_communications (contact_id, direction, from_email, to_email, cc_emails, bcc_emails, subject, body_text, body_html, message_id, thread_id, status, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        data.contact_id,
        data.direction,
        data.from_email,
        data.to_email,
        data.cc_emails ? JSON.stringify(data.cc_emails) : null,
        data.bcc_emails ? JSON.stringify(data.bcc_emails) : null,
        data.subject || null,
        data.body_text || null,
        data.body_html || null,
        data.message_id || null,
        data.thread_id || null,
        data.status,
        data.sent_at
      ]
    );

    const email = await getOne<{ id: string }>(
      'SELECT id FROM email_communications WHERE contact_id = ? AND sent_at = ? ORDER BY created_at DESC LIMIT 1',
      [data.contact_id, data.sent_at]
    );
    return email!.id;
  },

  async updateStatus(id: string, status: EmailCommunication['status']): Promise<void> {
    await executeSingle(
      'UPDATE email_communications SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [status, id]
    );
  }
};

// SMS Communication Model
export const SMSCommunicationModel = {
  async getByContactId(contactId: string, limit = 50, offset = 0): Promise<SMSCommunication[]> {
    return executeQuery<SMSCommunication>(
      'SELECT * FROM sms_communications WHERE contact_id = ? ORDER BY sent_at DESC LIMIT ? OFFSET ?',
      [contactId, limit, offset]
    );
  },

  async getById(id: string): Promise<SMSCommunication | null> {
    return getOne<SMSCommunication>('SELECT * FROM sms_communications WHERE id = ?', [id]);
  },

  async create(data: Omit<SMSCommunication, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO sms_communications (contact_id, direction, from_phone, to_phone, message_text, status, provider, provider_message_id, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        data.contact_id,
        data.direction,
        data.from_phone,
        data.to_phone,
        data.message_text,
        data.status,
        data.provider || null,
        data.provider_message_id || null,
        data.sent_at
      ]
    );

    const sms = await getOne<{ id: string }>(
      'SELECT id FROM sms_communications WHERE contact_id = ? AND sent_at = ? ORDER BY created_at DESC LIMIT 1',
      [data.contact_id, data.sent_at]
    );
    return sms!.id;
  },

  async updateStatus(id: string, status: SMSCommunication['status']): Promise<void> {
    await executeSingle(
      'UPDATE sms_communications SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [status, id]
    );
  }
};

// Communication History Model - combines all communication types
export const CommunicationHistoryModel = {
  async getByContactId(contactId: string, limit = 50, offset = 0): Promise<CommunicationHistoryItem[]> {
    // Get Facebook messages
    const facebookMessages = await executeQuery<any>(
      `SELECT
        fm.id,
        'facebook' as type,
        fc.contact_id,
        CASE WHEN fm.is_from_page = 1 THEN 'outbound' ELSE 'inbound' END as direction,
        fm.message_text as content,
        NULL as subject,
        FROM_UNIXTIME(fm.timestamp / 1000) as timestamp,
        NULL as status,
        JSON_OBJECT(
          'facebook_message_id', fm.facebook_message_id,
          'message_type', fm.message_type,
          'attachments', fm.attachments,
          'conversation_id', fm.conversation_id
        ) as metadata
       FROM facebook_messages fm
       JOIN facebook_conversations fc ON fm.conversation_id = fc.id
       WHERE fc.contact_id = ?`,
      [contactId]
    );

    // Get email communications
    const emails = await executeQuery<any>(
      `SELECT
        id,
        'email' as type,
        contact_id,
        direction,
        COALESCE(body_text, body_html, '') as content,
        subject,
        sent_at as timestamp,
        status,
        JSON_OBJECT(
          'from_email', from_email,
          'to_email', to_email,
          'cc_emails', cc_emails,
          'bcc_emails', bcc_emails,
          'message_id', message_id,
          'thread_id', thread_id
        ) as metadata
       FROM email_communications
       WHERE contact_id = ?`,
      [contactId]
    );

    // Get SMS communications
    const smsMessages = await executeQuery<any>(
      `SELECT
        id,
        'sms' as type,
        contact_id,
        direction,
        message_text as content,
        NULL as subject,
        sent_at as timestamp,
        status,
        JSON_OBJECT(
          'from_phone', from_phone,
          'to_phone', to_phone,
          'provider', provider,
          'provider_message_id', provider_message_id
        ) as metadata
       FROM sms_communications
       WHERE contact_id = ?`,
      [contactId]
    );

    // Combine all communications and sort by timestamp
    const allCommunications = [
      ...facebookMessages,
      ...emails,
      ...smsMessages
    ];

    // Sort by timestamp descending (newest first)
    allCommunications.sort((a, b) => {
      const timestampA = new Date(a.timestamp).getTime();
      const timestampB = new Date(b.timestamp).getTime();
      return timestampB - timestampA;
    });

    // Apply pagination
    const paginatedResults = allCommunications.slice(offset, offset + limit);

    // Parse metadata JSON strings back to objects
    return paginatedResults.map(item => ({
      ...item,
      metadata: typeof item.metadata === 'string' ? JSON.parse(item.metadata) : item.metadata
    }));
  },

  async getCount(contactId: string): Promise<number> {
    // Count Facebook messages
    const facebookCount = await getOne<{ count: number }>(
      `SELECT COUNT(*) as count
       FROM facebook_messages fm
       JOIN facebook_conversations fc ON fm.conversation_id = fc.id
       WHERE fc.contact_id = ?`,
      [contactId]
    );

    // Count email communications
    const emailCount = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM email_communications WHERE contact_id = ?',
      [contactId]
    );

    // Count SMS communications
    const smsCount = await getOne<{ count: number }>(
      'SELECT COUNT(*) as count FROM sms_communications WHERE contact_id = ?',
      [contactId]
    );

    return (facebookCount?.count || 0) + (emailCount?.count || 0) + (smsCount?.count || 0);
  }
};

// Invoice Model
export const InvoiceModel = {
  async getAll(limit = 50, offset = 0): Promise<InvoiceWithOrder[]> {
    return executeQuery<InvoiceWithOrder>(
      `SELECT i.*,
              o.order_date,
              o.status as order_status,
              o.notes as order_notes,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM invoices i
       LEFT JOIN orders o ON i.order_id = o.id
       LEFT JOIN contacts c ON o.contact_id = c.id
       ORDER BY i.created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getById(id: string): Promise<InvoiceWithOrder | null> {
    return getOne<InvoiceWithOrder>(
      `SELECT i.*,
              o.order_date,
              o.status as order_status,
              o.notes as order_notes,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM invoices i
       LEFT JOIN orders o ON i.order_id = o.id
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE i.id = ?`,
      [id]
    );
  },

  async getByOrderId(orderId: string): Promise<InvoiceWithOrder | null> {
    return getOne<InvoiceWithOrder>(
      `SELECT i.*,
              o.order_date,
              o.status as order_status,
              o.notes as order_notes,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM invoices i
       LEFT JOIN orders o ON i.order_id = o.id
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE i.order_id = ?`,
      [orderId]
    );
  },

  async getByInvoiceNumber(invoiceNumber: string): Promise<InvoiceWithOrder | null> {
    return getOne<InvoiceWithOrder>(
      `SELECT i.*,
              o.order_date,
              o.status as order_status,
              o.notes as order_notes,
              c.name as contact_name,
              c.email as contact_email,
              c.phone as contact_phone,
              c.city as contact_city,
              c.state as contact_state,
              c.address as contact_address, c.latitude as contact_latitude, c.longitude as contact_longitude
       FROM invoices i
       LEFT JOIN orders o ON i.order_id = o.id
       LEFT JOIN contacts c ON o.contact_id = c.id
       WHERE i.invoice_number = ?`,
      [invoiceNumber]
    );
  },

  async create(data: Omit<Invoice, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO invoices (order_id, invoice_number, amount, status, due_date) VALUES (?, ?, ?, ?, ?)',
      [data.order_id, data.invoice_number, data.amount, data.status, data.due_date]
    );

    const invoice = await getOne<{ id: string }>(
      'SELECT id FROM invoices WHERE invoice_number = ? ORDER BY created_at DESC LIMIT 1',
      [data.invoice_number]
    );
    return invoice!.id;
  },

  async update(id: string, data: Partial<Omit<Invoice, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (data.invoice_number !== undefined) {
      fields.push('invoice_number = ?');
      values.push(data.invoice_number);
    }
    if (data.amount !== undefined) {
      fields.push('amount = ?');
      values.push(data.amount);
    }
    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
    }
    if (data.due_date !== undefined) {
      fields.push('due_date = ?');
      values.push(data.due_date);
    }
    if (data.invoice_date !== undefined) {
      fields.push('invoice_date = ?');
      values.push(data.invoice_date);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE invoices SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM invoices WHERE id = ?', [id]);
  },

  async getCount(): Promise<number> {
    const result = await getOne<{ count: number }>('SELECT COUNT(*) as count FROM invoices');
    return result?.count || 0;
  },

  async generateInvoiceNumber(): Promise<string> {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const timestamp = Date.now();
    const random = Math.floor(Math.random() * 1000);
    return `INV-${year}${month}-${timestamp}-${random}`;
  },

  async createFromOrder(orderId: string): Promise<string> {
    // Get order details
    const order = await OrderModel.getWithItems(orderId);
    if (!order) {
      throw new Error('Order not found');
    }

    // Check if invoice already exists for this order
    const existingInvoice = await this.getByOrderId(orderId);
    if (existingInvoice) {
      throw new Error('Invoice already exists for this order');
    }

    // Generate invoice number
    const invoiceNumber = await this.generateInvoiceNumber();

    // Set due date (1 day from now)
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 1);

	    // Determine invoice status based on order status
	    // Treat both "Paid" and "Complete" orders as fully paid invoices
	    const orderStatus = String(order.status || '').toLowerCase();
	    let status: Invoice['status'] = 'pending';
	    if (orderStatus === 'paid' || orderStatus === 'complete' || orderStatus === 'completed') {
	      status = 'paid';
	    }

    // Create invoice
    return await this.create({
      order_id: orderId,
      invoice_number: invoiceNumber,
      amount: order.total,
      status: status,
      due_date: dueDate.toISOString().split('T')[0]
    });
  }
};

// Trip model
export interface Trip {
  id: string;
  name: string;
  description?: string;
  trip_date?: string;
  status: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface TripWithDetails extends Trip {
  order_count?: number;
  total_distance?: number;
  total_revenue?: number;
  creator_name?: string;
}

export interface TripOrder {
  id: string;
  trip_id: string;
  order_id: string;
  sequence_order: number;
  notes?: string;
  created_at: string;
}

export interface TripOrderWithDetails extends TripOrder {
  contact_id?: string;
  contact_name?: string;
  contact_phone?: string;
  contact_address?: string;
  contact_city?: string;
  contact_state?: string;
  contact_zip?: string;
  contact_latitude?: number | null;
  contact_longitude?: number | null;
  order_total?: number;
  order_status?: string;
  order_date?: string;
}

export const TripModel = {
  async getAll(createdBy?: string, limit = 50, offset = 0): Promise<TripWithDetails[]> {
    if (createdBy) {
      return executeQuery<TripWithDetails>(
        `SELECT t.*,
                COUNT(DISTINCT to2.id) as order_count,
                CONCAT(p.first_name, ' ', p.last_name) as creator_name
         FROM trips t
         LEFT JOIN trip_orders to2 ON t.id = to2.trip_id
         LEFT JOIN profiles p ON t.created_by COLLATE utf8mb4_general_ci = p.id COLLATE utf8mb4_general_ci
         WHERE t.created_by = ?
         GROUP BY t.id
         ORDER BY t.created_at DESC LIMIT ? OFFSET ?`,
        [createdBy, limit, offset]
      );
    }
    return executeQuery<TripWithDetails>(
      `SELECT t.*,
              COUNT(DISTINCT to2.id) as order_count,
              CONCAT(p.first_name, ' ', p.last_name) as creator_name
       FROM trips t
       LEFT JOIN trip_orders to2 ON t.id = to2.trip_id
       LEFT JOIN profiles p ON t.created_by COLLATE utf8mb4_general_ci = p.id COLLATE utf8mb4_general_ci
       GROUP BY t.id
       ORDER BY t.created_at DESC LIMIT ? OFFSET ?`,
      [limit, offset]
    );
  },

  async getById(id: string): Promise<TripWithDetails | null> {
    return getOne<TripWithDetails>(
      `SELECT t.*,
              COUNT(DISTINCT to2.id) as order_count,
              CONCAT(p.first_name, ' ', p.last_name) as creator_name
       FROM trips t
       LEFT JOIN trip_orders to2 ON t.id = to2.trip_id
       LEFT JOIN profiles p ON t.created_by COLLATE utf8mb4_general_ci = p.id COLLATE utf8mb4_general_ci
       WHERE t.id = ?
       GROUP BY t.id`,
      [id]
    );
  },

  async create(data: Omit<Trip, 'id' | 'created_at' | 'updated_at'>): Promise<string> {
    await executeSingle(
      'INSERT INTO trips (name, description, trip_date, status, created_by) VALUES (?, ?, ?, ?, ?)',
      [data.name, data.description || null, data.trip_date || null, data.status || 'planned', data.created_by || null]
    );

    const trip = await getOne<{ id: string }>(
      'SELECT id FROM trips WHERE name = ? AND created_by = ? ORDER BY created_at DESC LIMIT 1',
      [data.name, data.created_by || null]
    );
    return trip!.id;
  },

  async update(id: string, data: Partial<Omit<Trip, 'id' | 'created_at' | 'updated_at'>>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];

    if (data.name !== undefined) {
      fields.push('name = ?');
      values.push(data.name);
    }
    if (data.description !== undefined) {
      fields.push('description = ?');
      values.push(data.description || null);
    }
    if (data.trip_date !== undefined) {
      fields.push('trip_date = ?');
      values.push(data.trip_date || null);
    }
    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
    }

    if (fields.length === 0) return;

    values.push(id);
    await executeSingle(
      `UPDATE trips SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
  },

  async delete(id: string): Promise<void> {
    await executeSingle('DELETE FROM trips WHERE id = ?', [id]);
  }
};

export const TripOrderModel = {
  async getByTripId(tripId: string): Promise<TripOrderWithDetails[]> {
    return executeQuery<TripOrderWithDetails>(
      `SELECT to2.*,
              c.id as contact_id,
              c.name as contact_name,
              c.phone as contact_phone,
              c.address as contact_address,
              c.city as contact_city,
              c.state as contact_state,
              c.zip as contact_zip,
              c.latitude as contact_latitude,
              c.longitude as contact_longitude,
              o.total as order_total,
              o.status as order_status,
              o.order_date
       FROM trip_orders to2
       JOIN orders o ON to2.order_id = o.id
       JOIN contacts c ON o.contact_id = c.id
       WHERE to2.trip_id = ?
       ORDER BY to2.sequence_order ASC`,
      [tripId]
    );
  },

  async addOrder(tripId: string, orderId: string, sequenceOrder: number, notes?: string): Promise<string> {
    await executeSingle(
      'INSERT INTO trip_orders (trip_id, order_id, sequence_order, notes) VALUES (?, ?, ?, ?)',
      [tripId, orderId, sequenceOrder, notes || null]
    );

    const tripOrder = await getOne<{ id: string }>(
      'SELECT id FROM trip_orders WHERE trip_id = ? AND order_id = ? ORDER BY created_at DESC LIMIT 1',
      [tripId, orderId]
    );
    return tripOrder!.id;
  },

  async updateSequence(id: string, sequenceOrder: number): Promise<void> {
    await executeSingle(
      'UPDATE trip_orders SET sequence_order = ? WHERE id = ?',
      [sequenceOrder, id]
    );
  },

  async removeOrder(tripId: string, orderId: string): Promise<void> {
    await executeSingle(
      'DELETE FROM trip_orders WHERE trip_id = ? AND order_id = ?',
      [tripId, orderId]
    );
  },

  async updateAllSequences(tripId: string, orderSequences: { orderId: string; sequence: number }[]): Promise<void> {
    for (const item of orderSequences) {
      await executeSingle(
        'UPDATE trip_orders SET sequence_order = ? WHERE trip_id = ? AND order_id = ?',
        [item.sequence, tripId, item.orderId]
      );
    }
  }
};
