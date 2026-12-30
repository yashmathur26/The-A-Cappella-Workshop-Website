import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { CreditCard, DollarSign, AlertCircle } from "lucide-react";

interface PaymentOptionsProps {
  registrationIds: string[];
  totalAmount: number;
  onCancel: () => void;
}

export function PaymentOptions({ registrationIds, totalAmount, onCancel }: PaymentOptionsProps) {
  const [paymentType, setPaymentType] = useState<"full" | "deposit">("full");
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const checkoutMutation = useMutation({
    mutationFn: async (data: { registrationIds: string[]; paymentType: "full" | "deposit" }) => {
      const response = await apiRequest("POST", "/api/checkout", data);
      return response.json();
    },
    onSuccess: (data) => {
      if (data.url) {
        window.location.href = data.url;
      } else {
        throw new Error("No checkout URL received");
      }
    },
    onError: (error: any) => {
      toast({
        title: "Payment Error",
        description: error.message || "Failed to create checkout session",
        variant: "destructive",
      });
    },
  });

  const depositAmount = Math.round(totalAmount * 0.3); // $150 per $500 registration
  const remainingBalance = totalAmount - depositAmount;

  const handlePayment = () => {
    checkoutMutation.mutate({
      registrationIds,
      paymentType,
    });
  };

  return (
    <div className="space-y-6">
      <Card className="bg-white border border-line">
        <CardHeader>
          <CardTitle className="text-ink flex items-center">
            <CreditCard className="w-5 h-5 mr-2 text-brand-second" />
            Choose Payment Option
          </CardTitle>
          <CardDescription className="text-ink/75">
            Select how you'd like to pay for your camp registration(s)
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <RadioGroup value={paymentType} onValueChange={(value) => setPaymentType(value as "full" | "deposit")}>
            {/* Full Payment Option */}
            <div className="flex items-center space-x-3">
              <RadioGroupItem value="full" id="full" />
              <Label htmlFor="full" className="flex-1 cursor-pointer">
                <Card className="bg-mist border-line hover:bg-mist-deep transition-colors">
                  <CardContent className="p-4">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <h3 className="text-ink font-semibold">Pay in Full</h3>
                        <p className="text-ink/75 text-sm">Complete payment today</p>
                      </div>
                      <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200">
                        Save Money
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-2xl font-bold text-ink">${totalAmount}</span>
                      <span className="text-emerald-800 text-sm">✓ No additional fees</span>
                    </div>
                  </CardContent>
                </Card>
              </Label>
            </div>

            {/* Deposit Option */}
            <div className="flex items-center space-x-3">
              <RadioGroupItem value="deposit" id="deposit" />
              <Label htmlFor="deposit" className="flex-1 cursor-pointer">
                <Card className="bg-mist border-line hover:bg-mist-deep transition-colors">
                  <CardContent className="p-4">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <h3 className="text-ink font-semibold">Pay Deposit</h3>
                        <p className="text-ink/75 text-sm">Secure your spot with a deposit</p>
                      </div>
                      <Badge className="bg-mist text-brand border-line">
                        Popular
                      </Badge>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-2xl font-bold text-ink">${depositAmount}</span>
                        <span className="text-ink/75 text-sm">Today</span>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-ink/85">Remaining balance:</span>
                        <span className="text-amber-800 font-semibold">${remainingBalance}</span>
                      </div>
                      <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 mt-2">
                        <div className="flex items-start space-x-2">
                          <AlertCircle className="w-4 h-4 text-amber-800 mt-0.5 flex-shrink-0" />
                          <div className="text-amber-800 text-xs">
                            <p className="font-medium mb-1">Non-refundable deposit</p>
                            <p>We'll email you an invoice for the remaining ${remainingBalance} prior to the start of the program.</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Label>
            </div>
          </RadioGroup>

          <div className="bg-mist border border-line rounded-lg p-4">
            <h4 className="text-ink font-medium mb-2">Payment Method</h4>
            <div className="flex gap-2 text-sm text-ink/75">
              <span className="bg-mist px-3 py-2 rounded">💳 Credit/Debit Cards</span>
            </div>
            <p className="text-ink/70 text-xs mt-2">Secure checkout powered by Stripe</p>
          </div>

          <div className="flex space-x-3">
            <Button
              onClick={onCancel}
              variant="outline"
              className="flex-1 bg-mist border-line text-ink hover:bg-mist-deep"
            >
              Cancel
            </Button>
            <Button
              onClick={handlePayment}
              className="flex-1"
              disabled={checkoutMutation.isPending}
            >
              <DollarSign className="w-4 h-4 mr-2" />
              {checkoutMutation.isPending 
                ? "Processing..." 
                : `Pay ${paymentType === "full" ? `$${totalAmount}` : `$${depositAmount} Deposit`}`
              }
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}