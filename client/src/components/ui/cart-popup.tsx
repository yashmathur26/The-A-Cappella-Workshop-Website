import { useState } from 'react';
import { Link } from 'wouter';
import { X, ShoppingCart } from 'lucide-react';
import { CartManager } from '@/lib/cart';
import { FREE_CHECKOUT } from '@/lib/season';
import { Panel } from '@/components/ui/panel';
import { BrandButton } from '@/components/ui/brand-button';

interface CartPopupProps {
  isOpen: boolean;
  onClose: () => void;
}

export function CartPopup({ isOpen, onClose }: CartPopupProps) {
  const cartItems = CartManager.getCartItems();
  const cartTotal = FREE_CHECKOUT ? 0 : CartManager.getCartTotal();

  return (
    <>
      {/* Backdrop */}
      <div 
        className={`fixed inset-0 bg-ink/60 z-40 transition-opacity duration-300 ${
          isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />
      
      {/* Side Drawer */}
      <div className={`fixed top-0 right-0 h-full w-full max-w-md z-50 transform transition-transform duration-300 ease-out ${
        isOpen ? 'translate-x-0' : 'translate-x-full'
      }`}>
        <Panel className="h-full rounded-none rounded-l-lg border-r-0 flex flex-col">
          <div className="p-6 border-b border-line">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <ShoppingCart className="text-brand" size={24} />
                <h3 className="text-2xl font-bold text-ink">My Shopping Bag</h3>
              </div>
              <button
                onClick={onClose}
                className="text-ink/75 hover:text-ink transition-colors p-2 hover:bg-mist-deep rounded-full"
              >
                <X size={24} />
              </button>
            </div>
            <p className="text-ink/75 text-sm mt-2">({cartItems.length} Items)</p>
          </div>
          
          <div className="flex-1 overflow-y-auto p-6">
            {cartItems.length === 0 ? (
              <div className="text-center py-12">
                <ShoppingCart className="text-ink/50 mx-auto mb-4" size={48} />
                <p className="text-ink/75">There are no items in your shopping bag.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {cartItems.map(item => (
                  <div key={item.weekId} className="bg-mist rounded-lg p-4 hover:bg-mist-deep transition-colors">
                    <div className="flex justify-between items-start">
                      <div>
                        <h4 className="text-ink font-medium">{item.label}</h4>
                        <p className="text-ink/75 text-sm">Week Duration: 5 days</p>
                      </div>
                      <span className="text-brand font-bold text-lg">${item.price}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          
          {cartItems.length > 0 && (
            <div className="p-6 border-t border-line space-y-4">
              <div className="flex justify-between text-xl font-bold">
                <span className="text-ink">Subtotal</span>
                <span className="text-brand">${cartTotal}.00</span>
              </div>
              <Link href="/register" onClick={onClose}>
                <BrandButton className="w-full text-lg py-3">
                  Complete Registration
                </BrandButton>
              </Link>
              <button
                onClick={onClose}
                className="w-full py-3 px-4 text-ink/85 hover:text-ink transition-colors border border-line rounded-lg hover:bg-mist"
              >
                Continue Shopping
              </button>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}