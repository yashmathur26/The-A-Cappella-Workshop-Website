import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Form, FormField, FormItem, FormLabel, FormControl, FormMessage } from "@/components/ui/form";
import { X, Plus } from "lucide-react";

const addStudentSchema = z.object({
  firstName: z.string().min(1, "First name is required").max(40, "First name must be 40 characters or less"),
  lastName: z.string().min(1, "Last name is required").max(40, "Last name must be 40 characters or less"),
  notes: z.string().max(400, "Notes must be 400 characters or less").optional().or(z.literal(""))
});

interface AddStudentModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function AddStudentModal({ isOpen, onClose }: AddStudentModalProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const form = useForm<z.infer<typeof addStudentSchema>>({
    resolver: zodResolver(addStudentSchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      notes: ""
    }
  });

  const addStudentMutation = useMutation({
    mutationFn: async (data: z.infer<typeof addStudentSchema>) => {
      console.log('Submitting student data:', data);
      const response = await apiRequest("POST", "/api/students", data);
      console.log('Student created:', response);
      return response;
    },
    onSuccess: () => {
      toast({
        title: "Student Added",
        description: "Your student has been added successfully.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/students"] });
      form.reset();
      onClose();
    },
    onError: (error: any) => {
      console.error('Error adding student:', error);
      toast({
        title: "Failed to Add Student",
        description: error.message || "An error occurred while adding the student.",
        variant: "destructive",
      });
    },
  });

  const onSubmit = (data: z.infer<typeof addStudentSchema>) => {
    console.log('Form submitted with data:', data);
    // Clean up empty notes field
    const cleanData = {
      firstName: data.firstName,
      lastName: data.lastName,
      notes: data.notes || undefined
    };
    console.log('Cleaned data:', cleanData);
    addStudentMutation.mutate(cleanData);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="bg-white border border-line">
        <DialogHeader>
          <DialogTitle className="text-ink">Add Student</DialogTitle>
          <DialogDescription className="text-ink/75">
            Add a student to your account for camp registration.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form 
            onSubmit={(e) => {
              console.log('Form onSubmit triggered');
              form.handleSubmit(onSubmit)(e);
            }} 
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="firstName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-ink">First Name</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        className="bg-mist border-line text-ink placeholder:text-ink/60"
                        placeholder="Enter first name"
                      />
                    </FormControl>
                    <FormMessage className="text-red-700" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="lastName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-ink">Last Name</FormLabel>
                    <FormControl>
                      <Input 
                        {...field} 
                        className="bg-mist border-line text-ink placeholder:text-ink/60"
                        placeholder="Enter last name"
                      />
                    </FormControl>
                    <FormMessage className="text-red-700" />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-ink">Notes (Optional)</FormLabel>
                  <FormControl>
                    <Textarea 
                      {...field}
                      className="bg-mist border-line text-ink placeholder:text-ink/60 resize-none"
                      placeholder="Any important notes about your student (allergies, special needs, etc.)"
                      rows={3}
                    />
                  </FormControl>
                  <FormMessage className="text-red-700" />
                </FormItem>
              )}
            />

            <div className="flex justify-end space-x-3 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  console.log('Cancel clicked');
                  onClose();
                }}
                className="bg-mist border-line text-ink hover:bg-mist-deep"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={addStudentMutation.isPending}
                className="bg-brand"
                onClick={(e) => {
                  console.log('Add Student button clicked', e.type);
                  // Don't prevent default - let form handle submission
                }}
              >
                {addStudentMutation.isPending ? "Adding..." : "Add Student"}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}